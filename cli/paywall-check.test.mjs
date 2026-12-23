import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { checkPaywall } from "./paywall-check.mjs";
function row(name, count, os_version = "27.0", app_build = "51") {
  return {
    name: "paywall_" + name,
    count,
    platform: "iOS",
    app_version: "2.0",
    app_build,
    os_version,
  };
}

test("a broken OS and build cannot hide behind healthy traffic", () => {
  const groups = checkPaywall([
    row("requested", 1000),
    row("rendered", 999),
    row("requested", 5, "27.1"),
    row("requested", 20, "27.0", "52"),
    row("rendered", 17, "27.0", "52"),
  ]);
  assert.deepEqual(
    groups.map((g) => g.status),
    ["ok", "no_renders", "low_render_rate"],
  );
});
test("exclude existing subscribers, count retries separately, handle tiny samples", () => {
  const [result, small] = checkPaywall([
    row("requested", 30),
    row("already_active", 10),
    row("rendered", 17),
    row("rendered"),
    row("retry", 5),
    row("load_failed", 7),
    row("requested", 4, "27.1"),
  ]);
  assert.equal(result.eligible, 20);
  assert.equal(result.rate, 0.9);
  assert.equal(result.status, "ok");
  assert.equal(small.status, "collecting");
});
test("missing or malformed data is never healthy", () => {
  assert.throws(() => checkPaywall([]));
  assert.throws(() => checkPaywall([row("requested", -1)]));
  assert.throws(() => checkPaywall([{ name: "paywall_requested" }]));
  assert.equal(checkPaywall([row("rendered", 6)])[0].status, "check_data");
  assert.equal(
    checkPaywall([row("requested", 5), row("rendered", 6)])[0].status,
    "check_data",
  );
});
test("CLI exit status distinguishes a warning from malformed input", () => {
  for (const [input, expected] of [
    [[], 1],
    [[row("requested", 20)], 2],
    [[row("requested", 20), row("rendered", 20)], 0],
  ]) {
    const run = spawnSync(process.execPath, ["cli/main.mjs", "paywall-check"], {
      input: JSON.stringify(input),
    });
    assert.equal(run.status, expected);
  }
});
