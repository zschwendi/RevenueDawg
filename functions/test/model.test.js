import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  validateCatalog,
  normalize,
  access,
  newer,
  credit,
} from "../src/model.js";
import { transaction, config, fixture } from "./fixture.js";
import { apple } from "../src/apple.js";
const token = randomUUID(),
  t = transaction(token),
  now = t.signedDate;
const sub = {
  ...t,
  productId: "example.pro.monthly",
  type: "Auto-Renewable Subscription",
  expiresDate: now + 5000,
};
const renewal = {
  originalTransactionId: t.originalTransactionId,
  environment: "Sandbox",
  signedDate: now,
  gracePeriodExpiresDate: now + 8000,
};
const grant = normalize(config, t);
test("immutable product vocabulary and offering references", () => {
  assert.throws(() =>
    validateCatalog({
      ...config.catalog,
      products: [...config.catalog.products, config.catalog.products[0]],
    }),
  );
  assert.throws(() =>
    validateCatalog({
      ...config.catalog,
      offerings: [{ id: "default", products: ["bad"] }],
    }),
  );
  assert.throws(() =>
    validateCatalog({
      ...config.catalog,
      products: config.catalog.products.map((p) => ({
        ...p,
        entitlement: "one",
      })),
    }),
  );
});
for (const [k, v] of Object.entries({
  environment: "Production",
  bundleId: "wrong",
  inAppOwnershipType: "FAMILY_SHARED",
  transactionId: "../oops",
  appAccountToken: null,
  productId: "other",
  quantity: -1,
  type: "Consumable",
  signedDate: 0,
}))
  test("rejects mismatched " + k, () =>
    assert.throws(() => normalize(config, { ...t, [k]: v })),
  );
test("renewal and grace end exactly at server cutoff", () => {
  for (const [status, end] of [
    [1, now + 5000],
    [4, now + 8000],
  ]) {
    const item = normalize(config, sub, status, renewal);
    assert.equal(access([item], end - 1).length, 1);
    assert.deepEqual(access([item], end), []);
    assert.equal(access([grant, item], end - 1)[0].until, null);
  }
  for (const status of [2, 3, 5])
    assert.deepEqual(
      access([normalize(config, sub, status, renewal)], now),
      [],
    );
  assert.throws(() =>
    normalize(config, sub, 4, { ...renewal, gracePeriodExpiresDate: null }),
  );
  assert.throws(() =>
    normalize(config, sub, 1, { ...renewal, originalTransactionId: "2" }),
  );
});
test("upgrades and revocations remove access", () => {
  for (const change of [{ isUpgraded: true }, { revocationDate: now }])
    assert.deepEqual(access([normalize(config, { ...t, ...change })], now), []);
});
test("newer renewal beats older events and revocation wins timestamp tie", () => {
  assert(!newer(grant, grant));
  assert(newer({ ...grant, state: "revoked" }, grant));
  assert(
    !newer(
      {
        ...grant,
        id: "42",
        purchasedAt: grant.purchasedAt - 1,
        signedAt: now + 10,
      },
      grant,
    ),
  );
  assert(!newer({ ...grant, signedAt: now - 1 }, grant));
  assert(
    newer({ ...grant, signedAt: now + 1 }, { ...grant, state: "revoked" }),
  );
});
test("consumable quantities are units, never access", () => {
  const coins = normalize(config, {
    ...t,
    productId: "example.credits.10",
    type: "Consumable",
    quantity: 2,
  });
  assert.equal(credit(coins), 20);
  assert.equal(credit({ ...coins, state: "revoked" }), 0);
  assert.deepEqual(access([coins], now), []);
});
test("real Apple verifier accepts local test chain only when explicitly trusted", async () => {
  const f = fixture();
  const s = transaction(token);
  assert.deepEqual(await f.apple.decode(f.jws(s)), s);
  for (const change of [{ environment: "Production" }, { bundleId: "other" }])
    await assert.rejects(
      f.apple.decode(f.jws({ ...s, ...change })),
      /invalid_apple_signature/,
    );
  const signed = f.jws(s);
  await assert.rejects(
    f.apple.decode(signed.split(".").slice(0, 2).join(".") + ".AAAA"),
    /invalid_apple_signature/,
  );
  const deployed = apple({
    ...config,
    key: "unused",
    issuer: "unused",
    keyId: "unused",
  });
  await assert.rejects(deployed.decode(signed), /invalid_apple_signature/);
  assert.throws(() => apple({ ...config, environment: "Xcode" }));
});
test("subscription status follows the signed latest transaction for that chain", async () => {
  const f = fixture();
  const latest = { ...sub, transactionId: "1002", signedDate: Date.now() };
  f.db.set(t.transactionId, { sale: sub, latest, status: 4, renewal });
  assert.equal(
    normalize(config, ...(await f.apple.current(t.transactionId))).id,
    "1002",
  );
  latest.appAccountToken = randomUUID();
  await assert.rejects(f.apple.current(t.transactionId), /wrong_chain/);
});
