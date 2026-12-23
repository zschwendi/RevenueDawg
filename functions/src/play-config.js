import { check } from "./model.js";

// The public Apple catalog stays unchanged. Each Play base plan maps to one existing grant.
export function validatePlay({ play, environment, catalog, project }) {
  check(environment === "Sandbox", "play_requires_sandbox");
  check(
    typeof play?.packageName === "string" &&
      /^[a-zA-Z][a-zA-Z0-9_]*(\.[a-zA-Z][a-zA-Z0-9_]*)+$/.test(
        play.packageName,
      ) &&
      typeof play.serviceAccount === "string" &&
      /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(
        play.serviceAccount.split("@")[0],
      ) &&
      play.serviceAccount.endsWith(
        "@" + project + ".iam.gserviceaccount.com",
      ) &&
      play.serviceAccount.split("@").length === 2,
    "invalid_play_identity",
  );
  const seen = new Set();
  check(
    Array.isArray(play.plans) &&
      play.plans.length > 0 &&
      play.plans.length <= 200,
    "invalid_play_plans",
  );
  const plans = play.plans.map(({ productId, basePlanId, catalogId }) => {
    const pair = productId + "/" + basePlanId;
    check(
      typeof productId === "string" &&
        /^[a-z0-9][a-z0-9_.]{0,99}$/.test(productId) &&
        typeof basePlanId === "string" &&
        /^[a-z0-9][a-z0-9-]{0,62}$/.test(basePlanId) &&
        catalog.products.some(
          (p) => p.id === catalogId && p.type === "subscription",
        ) &&
        !seen.has(pair),
      "invalid_play_plan",
    );
    seen.add(pair);
    return { productId, basePlanId, catalogId };
  });
  return {
    packageName: play.packageName,
    serviceAccount: play.serviceAccount,
    plans,
  };
}
