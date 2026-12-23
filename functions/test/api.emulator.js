import { readFileSync } from "node:fs";
import { playStore } from "../src/play.js";
import { Fault } from "../src/model.js";
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { transaction, config } from "./fixture.js";
import { local } from "./local.js";

test("Auth + HTTP + signed test StoreKit payloads + Firestore", async (t) => {
  const ctx = await local();
  t.after(() => ctx.close());
  const { post, user, jws, db, auth } = ctx;
  const alice = await user(),
    bob = await user(),
    admin = await user(true);
  const { appAccountToken, customer } = await post("customer", alice);
  const other = await post("customer", bob);
  const sale = transaction(appAccountToken);
  db.set(sale.transactionId, { sale });
  const verify = (s, who = alice, status = 200) =>
    post("verify", who, { signedTransaction: jws(s) }, status);
  const notification = (s, type, id = randomUUID()) => ({
    signedPayload: jws({
      notificationUUID: id,
      notificationType: type,
      signedDate: Date.now(),
      data: {
        environment: "Sandbox",
        bundleId: config.bundle,
        signedTransactionInfo: jws(s),
      },
    }),
  });
  await t.test("authentication and stable binding", async () => {
    await post("customer", null, {}, 401);
    await post("verify", "invalid", {}, 401);
    assert.equal(
      (await post("customer", alice)).appAccountToken,
      appAccountToken,
    );
    await post(
      "verify",
      alice,
      { active: true, customer: other.customer },
      400,
    );
    await post("apple", null, { signedPayload: "x.y.z" }, 400);
    await verify(sale, bob, 403);
    assert.equal((await verify(sale)).entitlements[0].id, "pro");
    assert.deepEqual(
      (await post("entitlements", bob, { customer })).entitlements,
      [],
    );
    assert.equal(
      (await post("transactions", bob, { customer })).items.length,
      0,
    );
    const conflict = transaction(other.appAccountToken, {
      transactionId: "555",
    });
    db.set("555", { sale: conflict });
    await verify(conflict, bob, 409);
  });
  await t.test(
    "linking a guest with Firebase preserves the purchase binding",
    async () => {
      const guest = await user();
      const identity = await post("customer", guest);
      const response = await fetch(
        "http://127.0.0.1:9199/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            idToken: guest,
            email: randomUUID() + "@example.invalid",
            password: randomUUID(),
            returnSecureToken: true,
          }),
        },
      );
      const linked = await response.json();
      assert.ok(linked.idToken);
      assert.deepEqual(await post("customer", linked.idToken), identity);
    },
  );
  await t.test(
    "read-only role cannot reconcile or read audit, revocation takes effect immediately",
    async () => {
      const reader = await user("reader");
      assert.equal(
        (await post("admin/customer", reader, { customer })).customer,
        customer,
      );
      await post("admin/reconcile", reader, { transaction: "1001" }, 403);
      await post("admin/audit", reader, {}, 403);
      await auth.setCustomUserClaims(
        (await auth.verifyIdToken(reader)).uid,
        {},
      );
      await post("admin/customer", reader, { customer }, 403);
    },
  );
  await t.test(
    "direct reads and writes are denied even for admin clients",
    async () => {
      const path =
        "http://127.0.0.1:8180/v1/projects/demo-revenuedawg/databases/(default)/documents/revenueDawg/Sandbox/customers/" +
        customer;
      for (const token of [alice, admin, null]) {
        const headers = token ? { authorization: "Bearer " + token } : {};
        for (const method of ["GET", "PATCH"]) {
          const response = await fetch(path, {
            method,
            headers: { ...headers, "content-type": "application/json" },
            body: method === "PATCH" ? '{"fields":{}}' : undefined,
          });
          assert.equal(response.status, 403, await response.text());
        }
      }
    },
  );
  await t.test(
    "client SDKs cannot mutate ledger, ownership, wallet or audit records",
    async () => {
      const base =
        "http://127.0.0.1:8180/v1/projects/demo-revenuedawg/databases/(default)/documents/revenueDawg/Sandbox/";
      for (const path of [
        "customers/" + customer + "/grants/1001",
        "customers/" + customer + "/balances/credits",
        "customers/" + customer + "/spends/" + randomUUID(),
        "transactions/1001",
        "chains/1001",
        "bindings/" + appAccountToken,
        "events/" + randomUUID(),
        "audit/test",
      ]) {
        for (const token of [alice, admin]) {
          const result = await fetch(base + path, {
            method: "PATCH",
            headers: {
              authorization: "Bearer " + token,
              "content-type": "application/json",
            },
            body: JSON.stringify({
              fields: { balance: { integerValue: "10" } },
            }),
          });
          assert.equal(result.status, 403, path);
        }
      }
      const snapshot = await post("entitlements", alice);
      assert.deepEqual(snapshot.balances, []);
      assert.equal(snapshot.entitlements[0].id, "pro");
    },
  );
  await t.test(
    "a credit amount, transaction ID or unsigned notification cannot mint units",
    async () => {
      const fields = {
        amount: 10,
        transactionId: "1982",
        product: "example.credits.10",
      };
      await post("verify", alice, fields, 400);
      await post("apple", null, fields, 400);
      await post("deposit", alice, fields, 404);
      await post(
        "spend",
        alice,
        { entitlement: "credits", amount: 1, key: randomUUID() },
        409,
      );
      assert.deepEqual((await post("entitlements", alice)).balances, []);
    },
  );
  await t.test(
    "notification UUID replay, delayed events and refund reversal",
    async () => {
      const refund = {
        ...sale,
        revocationDate: Date.now(),
        signedDate: Date.now(),
      };
      const event = notification(refund, "REFUND");
      await post("apple", null, event, 503);
      db.set(sale.transactionId, { sale: refund });
      assert.equal((await post("apple", null, event)).outcome, "recorded");
      assert.equal((await post("apple", null, event)).outcome, "duplicate");
      assert.deepEqual((await verify(sale)).entitlements, []);
      db.set(sale.transactionId, { sale });
      assert.equal(
        (await post("apple", null, notification(sale, "ONE_TIME_CHARGE")))
          .outcome,
        "stale",
      );
      assert.deepEqual((await post("entitlements", alice)).entitlements, []);
      const reversal = { ...sale, signedDate: Date.now() };
      db.set(sale.transactionId, { sale: reversal });
      await post("apple", null, notification(reversal, "REFUND_REVERSED"));
      assert.equal((await post("entitlements", alice)).entitlements.length, 1);
      assert.equal(
        (
          await post(
            "apple",
            null,
            notification(transaction(randomUUID()), "ONE_TIME_CHARGE"),
          )
        ).outcome,
        "unbound",
      );
    },
  );
  await t.test(
    "parallel deliveries issue one credit, spends are atomic, refund debt persists",
    async () => {
      const c = transaction(appAccountToken, {
        productId: "example.credits.10",
        type: "Consumable",
        originalTransactionId: "2001",
        transactionId: "2001",
      });
      db.set(c.transactionId, { sale: c });
      await Promise.all([
        verify(c),
        verify(c),
        post("apple", null, notification(c, "ONE_TIME_CHARGE")),
      ]);
      assert.equal((await post("entitlements", alice)).balances[0].balance, 10);
      const spend = { amount: 7, entitlement: "credits", key: randomUUID() };
      const receipts = await Promise.all([
        post("spend", alice, spend),
        post("spend", alice, spend),
      ]);
      assert.deepEqual(receipts[0], receipts[1]);
      await post("spend", alice, { ...spend, amount: 8 }, 409);
      await post("spend", alice, { ...spend, key: randomUUID() }, 409);
      await post("spend", bob, spend, 409);
      await post("spend", alice, { ...spend, amount: -5 }, 400);
      db.set(c.transactionId, {
        sale: { ...c, revocationDate: Date.now(), signedDate: Date.now() },
      });
      await post("apple", null, notification(c, "REFUND"));
      assert.equal((await post("entitlements", alice)).balances[0].balance, -7);
    },
  );
  await t.test(
    "grace, retry, renewal and out-of-order subscription updates",
    async () => {
      const s = transaction(other.appAccountToken, {
        transactionId: "3001",
        originalTransactionId: "3001",
        productId: "example.pro.monthly",
        type: "Auto-Renewable Subscription",
        expiresDate: Date.now() - 1,
      });
      const renewal = {
        originalTransactionId: "3001",
        environment: "Sandbox",
        signedDate: Date.now(),
        gracePeriodExpiresDate: Date.now() + 60000,
      };
      db.set("3001", { sale: s, status: 4, renewal });
      assert.equal((await verify(s, bob)).entitlements[0].state, "grace");
      db.set("3001", {
        sale: s,
        status: 3,
        renewal: { ...renewal, signedDate: Date.now() },
      });
      assert.deepEqual((await verify(s, bob)).entitlements, []);
      const latest = {
        ...s,
        transactionId: "3002",
        purchaseDate: Date.now(),
        expiresDate: Date.now() + 60000,
        signedDate: Date.now(),
      };
      db.set("3001", {
        sale: s,
        status: 1,
        latest,
        renewal: { ...renewal, signedDate: Date.now() },
      });
      assert.equal((await verify(s, bob)).entitlements[0].state, "active");
      db.set("3001", { sale: s, status: 2, renewal });
      await post("apple", null, notification(s, "EXPIRED"));
      assert.equal(
        (await post("entitlements", bob)).subscriptions[0].id,
        "3002",
      );
    },
  );
  await t.test(
    "opaque pagination is bounded and cannot cross customer scope",
    async () => {
      const member = await user();
      const owner = (await post("customer", member)).customer;
      const batch = ctx.store.db.batch();
      for (let i = 0; i < 51; i++) {
        const id = String(100000 + i);
        batch.create(ctx.store.collection("transactions").doc(id), {
          id,
          customer: owner,
        });
      }
      await batch.commit();
      const page = await post("transactions", member);
      assert.equal(page.items.length, 50);
      assert.equal(page.next, "100049");
      const tail = await post("transactions", member, { cursor: page.next });
      assert.equal(tail.items.length, 1);
      assert.equal(tail.next, null);
      await post("transactions", member, { cursor: "../admin" }, 400);
      assert(
        (await post("transactions", alice, { cursor: page.next })).items.every(
          (item) => item.customer === customer,
        ),
      );
    },
  );
  await t.test(
    "scoped admin reads, repair, denied and failed audit events",
    async () => {
      await post("admin/customer", alice, { customer }, 403);
      await post("admin/reconcile", admin, { transaction: "88888" }, 404);
      assert.equal(
        (await post("admin/customer", admin, { customer })).customer,
        customer,
      );
      assert.equal(
        (await post("admin/transactions", admin, { customer })).items.length,
        2,
      );
      assert.ok(
        (await post("admin/events", admin, { customer })).items.length >= 3,
      );
      db.set(sale.transactionId, {
        sale: { ...sale, signedDate: Date.now(), revocationDate: Date.now() },
      });
      await post("admin/reconcile", admin, { transaction: sale.transactionId });
      assert.deepEqual((await post("entitlements", alice)).entitlements, []);
      const log = (await post("admin/audit", admin)).items;
      for (const result of ["ok", "failed", "denied"])
        assert(log.some((i) => i.result === result));
      await auth.updateUser((await auth.verifyIdToken(admin)).uid, {
        disabled: true,
      });
      await post("admin/customer", admin, { customer }, 401);
    },
  );
});

test("Play routes stay closed without explicit settings", async (t) => {
  const ctx = await local();
  t.after(() => ctx.close());
  const user = await ctx.user();
  for (const path of ["play/customer", "play/verify"])
    await ctx.post(path, user, {}, 404);
});

test("Play license tests share the Apple Firebase ledger", async (t) => {
  const settings = {
    ...config,
    project: "demo-revenuedawg",
    play: JSON.parse(
      readFileSync(new URL("../../play.example.json", import.meta.url)),
    ),
  };
  let purchase,
    acks = 0,
    intercept,
    ackError = true;
  const proof = { purchaseToken: "synthetic/test-purchase-token" };
  const play = playStore(settings, {
    async get(raw) {
      assert.equal(raw, proof.purchaseToken);
      const snapshot = structuredClone(purchase);
      if (intercept) await intercept();
      return snapshot;
    },
    async acknowledge(product, raw) {
      assert.equal(raw, proof.purchaseToken);
      assert.equal(product, "pro");
      assert.equal(
        (await ctx.store.snapshot(apple.customer)).entitlements[0].id,
        "pro",
      );
      acks++;
      if (ackError) throw new Fault(503, "play_ack_pending");
      purchase.acknowledgementState = "ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED";
    },
  });
  const ctx = await local(play);
  t.after(() => ctx.close());
  const { post, user, jws, db } = ctx;
  const alice = await user(),
    bob = await user();
  const apple = await post("customer", alice);
  const android = await post("play/customer", alice);
  const other = await post("play/customer", bob);
  assert.equal(apple.customer, android.customer);
  assert.match(android.obfuscatedAccountId, /^[a-f0-9]{64}$/);
  assert.notEqual(android.obfuscatedAccountId, other.obfuscatedAccountId);
  assert(!JSON.stringify(android).includes("serviceAccount"));
  assert.equal(apple.catalog.products[0].id, android.plans[0].catalogId);
  const verify = (status = 200) => post("play/verify", alice, proof, status);
  const access = async () => (await post("entitlements", alice)).entitlements;
  const sample = {
    testPurchase: {},
    startTime: new Date(Date.now() - 10000).toISOString(),
    acknowledgementState: "ACKNOWLEDGEMENT_STATE_PENDING",
    subscriptionState: "SUBSCRIPTION_STATE_ACTIVE",
    externalAccountIdentifiers: {
      obfuscatedExternalAccountId: android.obfuscatedAccountId,
    },
    lineItems: [
      {
        productId: "pro",
        offerDetails: { basePlanId: "monthly" },
        expiryTime: new Date(Date.now() + 3600000).toISOString(),
        autoRenewingPlan: { autoRenewEnabled: true },
      },
    ],
  };
  await t.test(
    "reject unsigned client claims, unbound, pending, real-money, linked and unsupported plans",
    async () => {
      purchase = sample;
      await post("play/verify", null, proof, 401);
      await post("play/verify", bob, proof, 403);
      await post("play/verify", alice, { ...proof, product: "fake" }, 400);
      await post("play/verify", alice, { purchaseToken: ".." }, 400);
      for (const patch of [
        { testPurchase: undefined },
        { linkedPurchaseToken: "old" },
        { subscriptionState: "SUBSCRIPTION_STATE_PENDING" },
        { lineItems: [...sample.lineItems, ...sample.lineItems] },
        { lineItems: [{ ...sample.lineItems[0], productId: "wrong" }] },
        {
          lineItems: [
            {
              ...sample.lineItems[0],
              offerDetails: { basePlanId: "unexpected" },
            },
          ],
        },
        {
          lineItems: [{ ...sample.lineItems[0], autoRenewingPlan: undefined }],
        },
      ]) {
        purchase = { ...sample, ...patch };
        await verify(400);
      }
      assert.equal(acks, 0);
      assert.deepEqual(await access(), []);
    },
  );
  await t.test(
    "durable grant before acknowledgement, retry without duplicate or leaked token",
    async () => {
      purchase = structuredClone(sample);
      assert.equal((await verify(503)).error, "play_ack_pending");
      assert.equal((await access())[0].id, "pro");
      ackError = false;
      await verify();
      await verify();
      assert.equal(acks, 2);
      const history = await post("transactions", alice);
      assert.equal(history.items.length, 1);
      assert.match(history.items[0].key, /^gp-[a-f0-9]{60}$/);
      assert(!JSON.stringify(history).includes(proof.purchaseToken));
      assert(!JSON.stringify(history).includes(android.obfuscatedAccountId));
      assert(!JSON.stringify(history).includes(apple.appAccountToken));
      assert.deepEqual((await post("entitlements", bob)).entitlements, []);
    },
  );
  await t.test(
    "access follows cancellation, grace, pause, hold and expiry",
    async () => {
      for (const [state, allowed] of [
        ["CANCELED", 1],
        ["IN_GRACE_PERIOD", 1],
        ["PAUSED", 0],
        ["ON_HOLD", 0],
        ["EXPIRED", 0],
      ]) {
        purchase.subscriptionState = "SUBSCRIPTION_STATE_" + state;
        assert.equal((await verify()).entitlements.length, allowed);
      }
      purchase.subscriptionState = "SUBSCRIPTION_STATE_CANCELED";
      purchase.lineItems[0].expiryTime = new Date(
        Date.now() - 100,
      ).toISOString();
      assert.equal((await verify()).entitlements.length, 0);
    },
  );
  await t.test(
    "a delayed lookup cannot undo a newer store observation",
    async () => {
      purchase.lineItems[0].expiryTime = sample.lineItems[0].expiryTime;
      purchase.subscriptionState = "SUBSCRIPTION_STATE_ACTIVE";
      intercept = async () => {
        intercept = null;
        purchase.subscriptionState = "SUBSCRIPTION_STATE_ON_HOLD";
        await verify();
      };
      assert.equal((await verify(409)).error, "play_retry");
      assert.deepEqual(await access(), []);
    },
  );
  await t.test(
    "an Apple lifetime grant survives Play expiry and both use one Pro entitlement",
    async () => {
      purchase.subscriptionState = "SUBSCRIPTION_STATE_ACTIVE";
      await verify();
      const sale = transaction(apple.appAccountToken, {
        transactionId: "807001",
        originalTransactionId: "807001",
      });
      db.set(sale.transactionId, { sale });
      await post("verify", alice, { signedTransaction: jws(sale) });
      assert.equal((await access()).length, 1);
      purchase.subscriptionState = "SUBSCRIPTION_STATE_EXPIRED";
      const result = await verify();
      assert.equal(result.entitlements[0].product, "example.pro.forever");
      assert.equal(result.entitlements[0].until, null);
      assert.equal(result.subscriptions[0].state, "expired");
    },
  );
});
