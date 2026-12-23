import { writeFileSync, unlinkSync, readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
const project = "demo-revenuedawg";
const secret = "functions/.secret.local";
const settings = {
  project,
  environment: "Sandbox",
  play: JSON.parse(readFileSync("play.example.json", "utf8")),
  bundle: "example.revenuedawg",
  appId: 123456789,
  issuer: "local",
  keyId: "local",
  key: "invalid-test-key",
  catalog: JSON.parse(readFileSync("catalog.example.json", "utf8")),
};
if (process.argv[2] !== "request") {
  writeFileSync(secret, "RD_SETTINGS='" + JSON.stringify(settings) + "'\n", {
    flag: "wx",
    mode: 0o600,
  });
  try {
    execFileSync(
      "firebase",
      [
        "emulators:exec",
        "--only",
        "auth,firestore,functions",
        "--project",
        project,
        "node functions/test/smoke.js request",
      ],
      { stdio: "inherit" },
    );
  } finally {
    unlinkSync(secret);
  }
} else {
  assert.equal(process.env.GCLOUD_PROJECT, project);
  const url =
    "http://127.0.0.1:5001/" + project + "/us-central1/revenueDawg/v1/";
  const health = await fetch(url + "health");
  assert.equal(health.status, 200, await health.text());
  const headers = { "Content-Type": "application/json" };
  const user = await fetch(
    "http://127.0.0.1:9199/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo",
    { method: "POST", headers, body: '{"returnSecureToken":true}' },
  );
  const { idToken } = await user.json();
  assert(idToken);
  const post = (path, data = {}) =>
    fetch(url + path, {
      method: "POST",
      headers: { ...headers, Authorization: "Bearer " + idToken },
      body: JSON.stringify(data),
    });
  const customer = await post("customer");
  assert.equal(customer.status, 200);
  const apple = await customer.json();
  assert.equal(apple.environment, "Sandbox");
  const play = await (await post("play/customer")).json();
  assert.equal(play.customer, apple.customer);
  assert.equal(play.packageName, settings.play.packageName);
  assert.match(play.obfuscatedAccountId, /^[a-f0-9]{64}$/);
  assert.equal((await post("play/verify")).status, 400);
  const result = await post("entitlements");
  assert.deepEqual((await result.json()).entitlements, []);
  assert.equal(
    (await post("verify", { signedTransaction: "x.y.z" })).status,
    400,
  );
  assert.equal((await post("admin/transactions")).status, 403);
  console.log(
    "Functions emulator passed: health, sign-up, shared Apple and Play binding, snapshot, invalid signature, admin denial",
  );
}
