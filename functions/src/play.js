import { createHash } from "node:crypto";
import { GoogleAuth, Impersonated } from "google-auth-library";
import { check, Fault } from "./model.js";
import { validatePlay } from "./play-config.js";

const digest = (s) => createHash("sha256").update(s).digest("hex");
const account = (token) => digest("play-account:" + token);

function publisher(settings) {
  const auth = new GoogleAuth({
    scopes: ["https://www.googleapis.com/auth/cloud-platform"],
  });
  let client;
  return async () => {
    client ??= new Impersonated({
      sourceClient: await auth.getClient(),
      targetPrincipal: settings.serviceAccount,
      targetScopes: ["https://www.googleapis.com/auth/androidpublisher"],
      lifetime: 600,
    });
    const { token } = await client.getAccessToken();
    check(token, "play_unavailable", 503);
    return token;
  };
}

export function playApi(
  settings,
  authorize = publisher(settings),
  send = fetch,
) {
  const root =
    "https://androidpublisher.googleapis.com/androidpublisher/v3/applications/" +
    settings.packageName +
    "/purchases/";
  async function request(path, ack) {
    // The Publisher API puts purchase tokens in URLs. Never propagate transport errors.
    try {
      const response = await send(root + path, {
        method: ack ? "POST" : "GET",
        headers: {
          authorization: "Bearer " + (await authorize()),
          "content-type": "application/json",
        },
        body: ack ? "{}" : undefined,
        redirect: "error",
        signal: AbortSignal.timeout(10000),
      });
      if (!ack && [400, 404, 410].includes(response.status))
        throw new Fault(400, "invalid_play_purchase");
      if (response.ok) return ack ? undefined : await response.json();
    } catch (e) {
      if (e instanceof Fault && e.message === "invalid_play_purchase") throw e;
    }
    throw new Fault(503, ack ? "play_ack_pending" : "play_unavailable");
  }
  return {
    get: (token) =>
      request("subscriptionsv2/tokens/" + encodeURIComponent(token), false),
    acknowledge: (product, token) =>
      request(
        "subscriptions/" +
          encodeURIComponent(product) +
          "/tokens/" +
          encodeURIComponent(token) +
          ":acknowledge",
        true,
      ),
  };
}

const states = new Map([
  ["SUBSCRIPTION_STATE_ACTIVE", "active"],
  ["SUBSCRIPTION_STATE_CANCELED", "active"], // Paid through expiry.
  ["SUBSCRIPTION_STATE_IN_GRACE_PERIOD", "grace"],
  ["SUBSCRIPTION_STATE_ON_HOLD", "billingRetry"],
  ["SUBSCRIPTION_STATE_PAUSED", "paused"],
  ["SUBSCRIPTION_STATE_EXPIRED", "expired"],
]);

function timestamp(s) {
  check(
    typeof s === "string" &&
      /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d{1,9})?Z$/.test(s) &&
      Date.parse(s) > 0,
    "invalid_play_date",
  );
  return Date.parse(s);
}

export function playStore(config, provider) {
  const settings = validatePlay(config);
  const google = provider ?? playApi(settings);
  return {
    async customer(store, id) {
      return {
        customer: id,
        environment: "Sandbox",
        packageName: settings.packageName,
        obfuscatedAccountId: account(await store.identify(id)),
        plans: settings.plans,
      };
    },
    async verify(store, id, body) {
      const raw = body.purchaseToken;
      check(
        Object.keys(body).length === 1 &&
          typeof raw === "string" &&
          /^[\x21-\x7e]{1,4096}$/.test(raw) &&
          raw !== "." &&
          raw !== "..",
        "invalid_play_token",
      );
      const token = (await store.customer(id).get()).data()?.token;
      check(token, "unknown_customer", 404);
      const key = "gp-" + digest(settings.packageName + ":" + raw).slice(0, 60);
      // Capture the revision before contacting Google. A concurrent update must force a fresh lookup.
      const previous = (
        await store.collection("transactions").doc(key).get()
      ).data();
      const data = await google.get(raw);
      check(
        data?.testPurchase &&
          typeof data.testPurchase === "object" &&
          !Array.isArray(data.testPurchase),
        "play_test_only",
      );
      check(
        data.externalAccountIdentifiers?.obfuscatedExternalAccountId ===
          account(token),
        "owner_mismatch",
        403,
      );
      check(
        !data.linkedPurchaseToken &&
          !data.outOfAppPurchaseContext &&
          Array.isArray(data.lineItems) &&
          data.lineItems.length === 1,
        "unsupported_play_purchase",
      );
      const line = data.lineItems[0];
      const plan = settings.plans.find(
        (p) =>
          p.productId === line?.productId &&
          p.basePlanId === line.offerDetails?.basePlanId,
      );
      check(
        plan &&
          line.autoRenewingPlan &&
          !line.prepaidPlan &&
          !line.offerDetails.offerId &&
          !line.deferredItemReplacement &&
          !line.deferredItemRemoval &&
          !line.autoRenewingPlan.installmentDetails,
        "unsupported_play_plan",
      );
      const product = config.catalog.products.find(
        (p) => p.id === plan.catalogId,
      );
      const state = states.get(data.subscriptionState);
      check(state, "unsupported_play_state");
      const pending =
        data.acknowledgementState === "ACKNOWLEDGEMENT_STATE_PENDING";
      check(
        pending ||
          data.acknowledgementState === "ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED",
        "missing_play_ack_state",
      );
      const purchasedAt = timestamp(data.startTime),
        expiresAt = timestamp(line.expiryTime);
      const checkedAt = Date.now();
      check(
        purchasedAt <= checkedAt && expiresAt >= purchasedAt,
        "invalid_play_date",
      );
      const sale = {
        id: key,
        original: key,
        token,
        store: "play",
        environment: "Sandbox",
        product: product.id,
        type: "subscription",
        entitlement: product.entitlement,
        playProduct: plan.productId,
        basePlan: plan.basePlanId,
        playState: data.subscriptionState,
        revision: (previous?.revision ?? 0) + 1,
        checkedAt,
        purchasedAt,
        expiresAt,
        signedAt: null,
        renewalSignedAt: null,
        graceUntil: state === "grace" ? expiresAt : null,
        revokedAt: null,
        state,
        autoRenew: line.autoRenewingPlan.autoRenewEnabled === true ? 1 : 0,
        billingRetry: state === "billingRetry" || state === "grace",
        quantity: 1,
        units: 0,
        priceMilliunits: null,
        currency: null,
      };
      await store.record(sale, id);
      if (
        pending &&
        (state === "active" || state === "grace") &&
        expiresAt > Date.now()
      )
        await google.acknowledge(plan.productId, raw);
      return store.snapshot(id);
    },
  };
}
