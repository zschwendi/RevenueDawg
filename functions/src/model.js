export class Fault extends Error {
  constructor(status, code) {
    super(code);
    this.status = status;
  }
}
export function check(condition, code = "invalid_input", status = 400) {
  if (!condition) throw new Fault(status, code);
}
export const uuid = (s) =>
  typeof s === "string" &&
  /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(s);
export const numeric = (s) =>
  typeof s === "string" && /^[1-9][0-9]{0,39}$/.test(s);
export const name = (s) =>
  typeof s === "string" && /^[a-zA-Z][a-zA-Z0-9_.-]{0,99}$/.test(s);
const types = {
  consumable: "Consumable",
  nonConsumable: "Non-Consumable",
  subscription: "Auto-Renewable Subscription",
};
const positive = (n) => Number.isSafeInteger(n) && n > 0;

export function validateCatalog(c) {
  for (const list of [c?.products, c?.offerings]) {
    check(
      Array.isArray(list) && list.length > 0 && list.length <= 200,
      "catalog_size",
    );
    check(new Set(list.map((p) => p.id)).size === list.length, "duplicate_id");
  }
  const kinds = new Map();
  for (const p of c.products) {
    check(
      typeof p.id === "string" &&
        /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,99}$/.test(p.id) &&
        Object.hasOwn(types, p.type) &&
        name(p.entitlement),
      "invalid_product",
    );
    const money = p.type === "consumable";
    check(
      money ? positive(p.units) && p.units <= 1000000 : p.units === undefined,
      "invalid_units",
    );
    check(
      !kinds.has(p.entitlement) || kinds.get(p.entitlement) === money,
      "entitlement_conflict",
    );
    kinds.set(p.entitlement, money);
    check(
      Object.keys(p).every((k) =>
        ["id", "type", "units", "entitlement"].includes(k),
      ),
      "unknown_product_field",
    );
  }
  for (const o of c.offerings) {
    check(
      name(o.id) &&
        Array.isArray(o.products) &&
        o.products.length &&
        o.products.every((id) => c.products.some((p) => p.id === id)) &&
        new Set(o.products).size === o.products.length,
      "invalid_offering",
    );
    check(
      Object.keys(o).every((k) => ["id", "products"].includes(k)),
      "unknown_offering_field",
    );
  }
  return { products: c.products, offerings: c.offerings };
}

export function normalize(config, t, status = null, renewal = null) {
  check(
    t?.bundleId === config.bundle && t.environment === config.environment,
    "wrong_app",
  );
  check(
    numeric(t.transactionId) &&
      numeric(t.originalTransactionId) &&
      uuid(t.appAccountToken),
    "unbound_transaction",
    409,
  );
  check(
    t.inAppOwnershipType === "PURCHASED" &&
      !t.multiSeatInfo &&
      !t.bundleTransactionId,
    "unsupported_ownership",
  );
  const p = config.catalog.products.find((p) => p.id === t.productId);
  check(p && t.type === types[p.type], "product_mismatch");
  check(
    positive(t.signedDate) &&
      positive(t.purchaseDate) &&
      t.purchaseDate <= t.signedDate,
    "invalid_dates",
  );
  check(
    t.revocationDate === undefined || positive(t.revocationDate),
    "invalid_revocation",
  );
  const sub = p.type === "subscription";
  if (sub) {
    check(
      [1, 2, 3, 4, 5].includes(status) && positive(t.expiresDate),
      "missing_status",
      503,
    );
    check(
      renewal?.originalTransactionId === t.originalTransactionId &&
        renewal.environment === t.environment &&
        positive(renewal.signedDate),
      "renewal_mismatch",
    );
    if (status === 4)
      check(positive(renewal.gracePeriodExpiresDate), "missing_grace", 503);
  }
  const quantity = t.quantity ?? 1;
  check(positive(quantity) && quantity <= 10, "bad_quantity");
  const revoked = t.revocationDate !== undefined || status === 5;
  const state = revoked
    ? "revoked"
    : t.isUpgraded
      ? "upgraded"
      : sub
        ? ["", "active", "expired", "billingRetry", "grace", "revoked"][status]
        : "active";
  return {
    id: t.transactionId,
    original: t.originalTransactionId,
    token: t.appAccountToken.toLowerCase(),
    product: p.id,
    type: p.type,
    entitlement: p.entitlement,
    quantity,
    units: (p.units ?? 0) * quantity,
    purchasedAt: t.purchaseDate,
    signedAt: t.signedDate,
    renewalSignedAt: renewal?.signedDate ?? null,
    expiresAt: sub ? t.expiresDate : null,
    graceUntil: status === 4 ? renewal.gracePeriodExpiresDate : null,
    revokedAt: t.revocationDate ?? null,
    state,
    autoRenew: sub ? (renewal.autoRenewStatus ?? null) : null,
    billingRetry: sub ? renewal.isInBillingRetryPeriod === true : false,
    priceMilliunits: t.price ?? null,
    currency: t.currency ?? null,
    environment: t.environment,
  };
}

// Never let an older snapshot replace a later renewal or newer evidence for one sale.
export function newer(next, prev) {
  if (!prev) return true;
  if (next.store === "play") return next.revision > prev.revision;
  if (next.id !== prev.id) {
    if (next.purchasedAt !== prev.purchasedAt)
      return next.purchasedAt > prev.purchasedAt;
    if (prev.state === "upgraded" && next.state !== "upgraded") return true;
    if (next.state === "upgraded") return false;
  }
  if (
    next.signedAt < prev.signedAt ||
    (next.renewalSignedAt ?? 0) < (prev.renewalSignedAt ?? 0)
  )
    return false;
  if (
    next.signedAt !== prev.signedAt ||
    next.renewalSignedAt !== prev.renewalSignedAt
  )
    return true;
  return (
    ["revoked", "upgraded", "expired", "billingRetry"].includes(next.state) &&
    !["revoked", "upgraded", "expired", "billingRetry"].includes(prev.state)
  );
}
export const credit = (t) => (t?.state === "active" ? t.units : 0);
export function access(grants, now) {
  const allowed = new Map();
  for (const g of grants) {
    if (g.type === "consumable" || !["active", "grace"].includes(g.state))
      continue;
    const until = g.state === "grace" ? g.graceUntil : g.expiresAt;
    if (until !== null && until <= now) continue;
    const prev = allowed.get(g.entitlement);
    if (
      !prev ||
      (prev.until !== null && (until === null || until > prev.until))
    )
      allowed.set(g.entitlement, {
        id: g.entitlement,
        until,
        product: g.product,
        state: g.state,
      });
  }
  return [...allowed.values()];
}
