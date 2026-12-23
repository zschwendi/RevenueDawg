import { check, Fault, uuid, name, numeric, normalize } from "./model.js";
import { validatePaywall, assignment } from "./paywall.js";
import { customerId } from "./ledger.js";

const hash = (s) => typeof s === "string" && /^[a-f0-9]{64}$/.test(s);
const jws = (s) =>
  typeof s === "string" &&
  s.length <= 100000 &&
  /^[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]+$/.test(s);
const actions = [
  "customer",
  "transactions",
  "events",
  "audit",
  "reconcile",
  "paywall",
  "set-paywall",
];
export function handler({ config, store, apple, auth }) {
  const current = async (id) => normalize(config, ...(await apple.current(id)));
  async function confirmed(hint) {
    const t = await current(hint.transactionId);
    check(
      t.original === hint.originalTransactionId &&
        t.token === hint.appAccountToken?.toLowerCase(),
      "chain_conflict",
      409,
    );
    // If the server API still predates a signed refund or a renewal, let Apple retry.
    if (t.id === hint.transactionId) {
      check(
        !hint.revocationDate ||
          t.state === "revoked" ||
          t.signedAt > hint.signedDate,
        "apple_state_pending",
        503,
      );
    } else {
      check(t.purchasedAt >= hint.purchaseDate, "apple_state_pending", 503);
    }
    return t;
  }
  async function run(req) {
    const path = req.url.split("?")[0];
    if (path === "/v1/health" && req.method === "GET")
      return { status: "ok", version: 1, environment: config.environment };
    check(req.method === "POST", "method", 405);
    check(
      /^application\/json(?:;|$)/i.test(req.headers["content-type"] ?? ""),
      "json_required",
      415,
    );
    check(!req.rawBody || req.rawBody.length <= 120000, "body_too_large", 413);
    const b = req.body;
    check(b && typeof b === "object" && !Array.isArray(b));
    if (path === "/v1/apple") {
      check(jws(b.signedPayload));
      const { event, hint } = await apple.notification(b.signedPayload);
      if (!hint)
        return store.observe(
          event,
          event.type === "TEST" ? "test" : "unhandled",
        );
      if ((await store.collection("events").doc(event.id).get()).exists)
        return { outcome: "duplicate" };
      if (
        !uuid(hint.appAccountToken) ||
        !(
          await store
            .collection("bindings")
            .doc(hint.appAccountToken.toLowerCase())
            .get()
        ).exists
      )
        return store.observe(
          { ...event, source: hint.transactionId ?? null },
          "unbound",
        );
      const t = await confirmed(hint);
      return store.record(t, null, { ...event, source: hint.transactionId });
    }
    const token = /^Bearer ([^\s]+)$/.exec(
      req.headers.authorization ?? "",
    )?.[1];
    check(token, "auth_required", 401);
    let identity;
    try {
      identity = await auth.verifyIdToken(token, true);
    } catch {
      throw new Fault(401, "invalid_identity");
    }
    const id = customerId(identity.uid);
    switch (path) {
      case "/v1/customer":
        return {
          customer: id,
          appAccountToken: await store.identify(id),
          environment: config.environment,
          catalog: config.catalog,
        };
      case "/v1/paywall": {
        check(name(b.placement), "invalid_placement");
        const value = await store.paywall(b.placement);
        return assignment(validatePaywall(value, config.catalog), id);
      }
      case "/v1/entitlements":
        return store.snapshot(id);
      case "/v1/transactions":
        return store.page("transactions", cursor(b.cursor), id);
      case "/v1/verify": {
        check(jws(b.signedTransaction));
        const hint = await apple.decode(b.signedTransaction);
        const bound = (await store.customer(id).get()).data();
        check(
          bound &&
            uuid(hint.appAccountToken) &&
            hint.appAccountToken.toLowerCase() === bound.token,
          "owner_mismatch",
          403,
        );
        const t = await confirmed(hint);
        await store.record(t, id);
        return store.snapshot(id);
      }
      case "/v1/spend": {
        check(
          name(b.entitlement) &&
            uuid(b.key) &&
            Number.isSafeInteger(b.amount) &&
            b.amount > 0,
        );
        return store.spend(id, b);
      }
    }
    const action = path.slice("/v1/admin/".length);
    check(
      path.startsWith("/v1/admin/") && actions.includes(action),
      "unknown_endpoint",
      404,
    );
    const read = ["customer", "transactions", "events", "paywall"].includes(
      action,
    );
    const hasRole = (claims) =>
      claims?.rdAdmin === true || (read && claims?.rdReader === true);
    const allowed =
      hasRole(identity) &&
      typeof identity.firebase?.sign_in_provider === "string" &&
      identity.firebase.sign_in_provider !== "anonymous" &&
      Number.isInteger(identity.auth_time) &&
      Math.abs(Date.now() / 1000 - identity.auth_time) <= 900 &&
      hasRole((await auth.getUser(identity.uid)).customClaims);
    const paywall = action === "paywall" || action === "set-paywall";
    const target = paywall
      ? name(b.placement)
        ? b.placement
        : null
      : action !== "reconcile" && hash(b.customer)
        ? b.customer
        : numeric(b.transaction)
          ? b.transaction
          : null;
    return store.audit(id, action, target, allowed, async () => {
      if (action === "paywall") {
        check(name(b.placement), "invalid_placement");
        return store.paywall(b.placement);
      }
      if (action === "set-paywall") {
        return store.setPaywall(validatePaywall(b, config.catalog));
      }
      if (action === "customer") {
        check(hash(b.customer));
        return store.snapshot(b.customer);
      }
      if (action === "reconcile") {
        check(numeric(b.transaction));
        const existing = (
          await store.collection("transactions").doc(b.transaction).get()
        ).data();
        check(existing, "unknown_transaction", 404);
        return store.record(await current(b.transaction), existing.customer);
      }
      check(!b.customer || (action !== "audit" && hash(b.customer)));
      return store.page(action, cursor(b.cursor), b.customer);
    });
  }
  return async (req, res) => {
    res.set("Cache-Control", "no-store");
    res.set("X-Content-Type-Options", "nosniff");
    try {
      res.status(200).json(await run(req));
    } catch (e) {
      const error =
        e instanceof Fault ? e : new Fault(503, "service_unavailable");
      if (error.status >= 500)
        console.error(
          JSON.stringify({ operation: "request", error: error.message }),
        );
      res.status(error.status).json({ error: error.message });
    }
  };
}
function cursor(v) {
  check(
    v == null || (typeof v === "string" && /^[a-zA-Z0-9-]{1,64}$/.test(v)),
    "bad_cursor",
  );
  return v;
}
