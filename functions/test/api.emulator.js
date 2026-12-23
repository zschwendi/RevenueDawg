import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { transaction, config } from "./fixture.js";
import { readFileSync } from "node:fs";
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
  await t.test(
    "remote paywalls require admin, detect competing writes and roll back",
    async () => {
      const input = JSON.parse(
        readFileSync(new URL("../../paywall.example.json", import.meta.url)),
      );
      const reader = await user("reader");
      const placement = { placement: "default" };
      await post("paywall", null, placement, 401);
      await post("paywall", alice, { placement: "../bad" }, 400);
      assert.equal((await post("paywall", alice, placement)).variant, null);
      await post("admin/set-paywall", alice, input, 403);
      await post("admin/set-paywall", reader, input, 403);
      await post("admin/set-paywall", admin, { ...input, price: 1 }, 400);
      const published = await post("admin/set-paywall", admin, input);
      assert.equal(published.revision, 1);
      assert.deepEqual(
        await post("admin/paywall", reader, placement),
        published,
      );
      const mine = await post("paywall", alice, placement);
      assert.equal(mine.revision, 1);
      assert.ok(["control", "short"].includes(mine.variant.id));
      assert.deepEqual(
        await post("paywall", alice, {
          ...placement,
          customer: other.customer,
        }),
        mine,
      );
      await post("admin/set-paywall", admin, input, 409);
      const reset = await post("admin/set-paywall", admin, {
        ...published,
        variants: [],
      });
      assert.equal(reset.revision, 2);
      assert.equal((await post("paywall", alice, placement)).variant, null);
      const log = (await post("admin/audit", admin)).items;
      for (const result of ["ok", "denied", "failed"])
        assert(
          log.some(
            (i) =>
              i.action === "set-paywall" &&
              i.target === "default" &&
              i.result === result,
          ),
        );
    },
  );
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
