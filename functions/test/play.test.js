import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { playStore, playApi } from "../src/play.js";
import { validatePlay } from "../src/play-config.js";
import { config } from "./fixture.js";

const play = JSON.parse(
  readFileSync(new URL("../../play.example.json", import.meta.url)),
);
const settings = { ...config, project: "demo-revenuedawg", play };

test("Play settings are isolated to Sandbox and a valid subscription mapping", () => {
  assert.deepEqual(validatePlay(settings), play);
  assert.throws(
    () => playStore({ ...settings, environment: "Production" }),
    /play_requires_sandbox/,
  );
  assert.throws(
    () => playStore({ ...settings, project: "other" }),
    /invalid_play_identity/,
  );
  for (const plans of [
    [...play.plans, ...play.plans],
    [],
    [{ ...play.plans[0], catalogId: "example.credits.10" }],
  ]) {
    assert.throws(
      () => playStore({ ...settings, play: { ...play, plans } }),
      /invalid_play_plan/,
    );
  }
});
test("Publisher verifies and acknowledges with distinct routes and redacts network failures", async () => {
  const calls = [];
  const api = playApi(
    play,
    async () => "fixture",
    async (url, options) => {
      calls.push([url, options.method, options.redirect]);
      assert.equal(options.headers.authorization, "Bearer fixture");
      return Response.json({ testPurchase: {} });
    },
  );
  await api.get("a/b?");
  await api.acknowledge("pro", "a/b?");
  const root =
    "https://androidpublisher.googleapis.com/androidpublisher/v3/applications/com.example.revenuedawg/purchases/";
  assert.deepEqual(calls, [
    [root + "subscriptionsv2/tokens/a%2Fb%3F", "GET", "error"],
    [root + "subscriptions/pro/tokens/a%2Fb%3F:acknowledge", "POST", "error"],
  ]);
  const fail = playApi(
    play,
    async () => "fixture",
    async (url) => {
      throw new Error(url);
    },
  );
  await assert.rejects(fail.get("private-value"), {
    message: "play_unavailable",
    status: 503,
  });
  await assert.rejects(fail.acknowledge("pro", "private-value"), {
    message: "play_ack_pending",
    status: 503,
  });
});
