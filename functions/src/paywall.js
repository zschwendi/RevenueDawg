import { createHash } from "node:crypto";
import { check, name } from "./model.js";

function keys(value, allowed) {
  return (
    value &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.keys(value).every((k) => allowed.includes(k))
  );
}
function copy(value, length) {
  return (
    typeof value === "string" &&
    value.length <= length &&
    value.trim().length > 0 &&
    !/[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(value)
  );
}

// Every permitted field is presentation data. The deployed catalog alone defines grants.
export function validatePaywall(input, catalog) {
  check(keys(input, ["placement", "revision", "variants"]), "invalid_paywall");
  const { placement, revision, variants } = input;
  check(
    name(placement) &&
      Number.isSafeInteger(revision) &&
      revision >= 0 &&
      revision < Number.MAX_SAFE_INTEGER,
    "invalid_revision_or_placement",
  );
  check(Array.isArray(variants) && variants.length <= 8, "invalid_variants");
  const ids = new Set(),
    products = new Map(catalog.products.map((p) => [p.id, p]));
  let total = 0;
  const grants = new Set();
  for (const v of variants) {
    check(
      keys(v, ["id", "weight", "title", "benefits", "layout", "offering"]) &&
        name(v.id) &&
        !ids.has(v.id) &&
        Number.isInteger(v.weight) &&
        v.weight > 0 &&
        v.weight <= 100 &&
        ["standard", "compact"].includes(v.layout) &&
        copy(v.title, 80) &&
        Array.isArray(v.benefits) &&
        v.benefits.length > 0 &&
        v.benefits.length <= 6 &&
        v.benefits.every((b) => copy(b, 160)) &&
        new Set(v.benefits).size === v.benefits.length,
      "invalid_variant",
    );
    const offering = catalog.offerings.find((o) => o.id === v.offering);
    check(offering, "unknown_offering");
    for (const id of offering.products) {
      const p = products.get(id);
      check(
        p && ["subscription", "nonConsumable"].includes(p.type),
        "invalid_paywall_product",
      );
      grants.add(p.entitlement);
    }
    check(grants.size === 1, "mixed_entitlements");
    total += v.weight;
    ids.add(v.id);
  }
  check(!variants.length || total === 100, "invalid_weights");
  return { placement, revision, variants };
}

export function assignment(config, customer) {
  const { placement, revision, variants } = config;
  // A change to copy alone doesn't reshuffle an experiment.
  let bucket =
    createHash("sha256")
      .update(placement + ":" + customer)
      .digest()
      .readUInt32BE(0) % 100;
  for (const { weight, ...variant } of variants) {
    if (bucket < weight) return { placement, revision, variant };
    bucket -= weight;
  }
  return { placement, revision, variant: null };
}
