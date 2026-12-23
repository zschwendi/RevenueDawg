import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { validatePaywall, assignment } from "../src/paywall.js";
import { validateCatalog } from "../src/model.js";

const read = (name) =>
  JSON.parse(
    readFileSync(new URL("../../" + name + ".example.json", import.meta.url)),
  );
const catalog = validateCatalog(read("catalog"));
const config = read("paywall");
test("stable per-customer assignment exposes exactly one presentation", () => {
  const valid = validatePaywall(config, catalog);
  const variants = new Set();
  for (let i = 0; i < 100; i++) {
    const a = assignment(valid, String(i));
    assert.equal(
      a.variant.id,
      assignment({ ...valid, revision: 9 }, String(i)).variant.id,
    );
    assert.equal(a.variant.weight, undefined);
    assert.equal(a.variants, undefined);
    variants.add(a.variant.id);
  }
  assert.equal(variants.size, 2);
  assert.equal(
    assignment(validatePaywall({ ...config, variants: [] }, catalog), "abc")
      .variant,
    null,
  );
});
test("reject invalid copy, layouts, weights, grants, prices and unsupported plans", () => {
  for (const change of [
    { price: "$0" },
    { trial: 30 },
    { entitlement: "admin" },
    { layout: "web" },
    { title: " " },
    { benefits: ["same", "same"] },
    { benefits: ["foo\nbar"] },
    { benefits: [] },
    { title: "ab".repeat(41) },
    { weight: 49 },
    { id: "short" },
    { offering: "absent" },
    { offering: "extras" },
  ])
    assert.throws(() =>
      validatePaywall(
        {
          ...config,
          variants: [{ ...config.variants[0], ...change }, config.variants[1]],
        },
        catalog,
      ),
    );
  for (const change of [
    { placement: "../escape" },
    { revision: -1 },
    { variants: null },
    { extra: true },
  ])
    assert.throws(() => validatePaywall({ ...config, ...change }, catalog));
  const mixed = structuredClone(catalog);
  mixed.products[0].entitlement = "something_else";
  assert.throws(() => validatePaywall(config, mixed), /mixed_entitlements/);
});
