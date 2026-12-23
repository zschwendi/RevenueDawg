import { check } from "../functions/src/model.js";

// Accept one complete time window. Group by release AND OS so a large healthy
// cohort can't mask a broken one. Each record is an event or an event count.
const dimensions = ["app_version", "app_build", "platform", "os_version"];
const counters = new Map([
  ["paywall_requested", "requested"],
  ["paywall_rendered", "rendered"],
  ["paywall_already_active", "active"],
  ["paywall_load_failed", "failures"],
  ["paywall_retry", "retries"],
]);
export function checkPaywall(records) {
  check(Array.isArray(records) && records.length, "empty_event_window");
  const groups = new Map();
  for (const event of records) {
    const key = counters.get(event?.name);
    check(key, "unknown_paywall_metric");
    const values = dimensions.map((field) => event[field]);
    check(
      values.every(
        (v) => typeof v === "string" && /^[a-zA-Z0-9_.+-]{1,64}$/.test(v),
      ),
      "invalid_release_dimensions",
    );
    const id = JSON.stringify(values);
    if (!groups.has(id)) {
      groups.set(id, {
        ...Object.fromEntries(dimensions.map((d, i) => [d, values[i]])),
        requested: 0,
        rendered: 0,
        active: 0,
        failures: 0,
        retries: 0,
      });
    }
    const group = groups.get(id);
    const count = event.count === undefined ? 1 : event.count;
    check(
      Number.isSafeInteger(count) &&
        count >= 0 &&
        Number.isSafeInteger(group[key] + count),
      "invalid_event_count",
    );
    group[key] += count;
  }
  return Array.from(groups.values(), (group) => {
    const eligible = group.requested - group.active;
    const rate = eligible > 0 ? group.rendered / eligible : null;
    let status = "collecting";
    if (group.requested === 0 || group.rendered > eligible)
      status = "check_data";
    else if (eligible >= 5 && group.rendered === 0) status = "no_renders";
    else if (eligible >= 20) status = rate < 0.9 ? "low_render_rate" : "ok";
    return { ...group, eligible, rate, status };
  });
}
