import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import test from "node:test";
import { promisify } from "node:util";

test("validate locally and send the exact paywall commands to the authenticated API", async (t) => {
  const input = JSON.parse(readFileSync("paywall.example.json"));
  const calls = [];
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    calls.push([
      req.method,
      req.url,
      req.headers.authorization,
      JSON.parse(Buffer.concat(chunks)),
    ]);
    res.end(JSON.stringify({ revision: 1 }));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const run = async (...args) =>
    JSON.parse(
      (
        await promisify(execFile)(process.execPath, ["cli/main.mjs", ...args], {
          env: {
            ...process.env,
            RD_URL: "http://127.0.0.1:" + server.address().port,
            RD_TOKEN: "fixture",
          },
        })
      ).stdout,
    );
  assert.deepEqual(
    await run(
      "paywall-validate",
      "paywall.example.json",
      "catalog.example.json",
    ),
    input,
  );
  await run("paywall");
  await run("paywall-get", "home");
  await run("paywall-set", "paywall.example.json");
  assert.deepEqual(calls, [
    ["POST", "/v1/paywall", "Bearer fixture", { placement: "default" }],
    ["POST", "/v1/admin/paywall", "Bearer fixture", { placement: "home" }],
    ["POST", "/v1/admin/set-paywall", "Bearer fixture", input],
  ]);
});
