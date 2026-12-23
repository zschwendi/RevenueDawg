import { execFileSync } from "node:child_process";
import { createInterface } from "node:readline/promises";
import { createHash, createPrivateKey } from "node:crypto";
import { readFileSync, realpathSync, writeFileSync, renameSync } from "node:fs";
import { validatePaywall } from "../functions/src/paywall.js";
import { validateCatalog, check, uuid } from "../functions/src/model.js";
const [command, arg, extra] = process.argv.slice(2);
const print = (value) => console.log(JSON.stringify(value, null, 2));
const run = (cmd, args, options = {}) =>
  execFileSync(cmd, args, { stdio: "inherit", ...options });
const projectOK = (s) =>
  typeof s === "string" && /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(s);
const firebase = (project, ...args) =>
  run("firebase", [...args, "--project", project]);
const nodeVersion = () =>
  check(
    Number(process.versions.node.split(".")[0]) === 24 &&
      Number(process.versions.node.split(".")[1]) >= 12,
    "Use Node 24 LTS (24.12+)",
  );
const load = (path) => validateCatalog(JSON.parse(readFileSync(path, "utf8")));
function doctor() {
  nodeVersion();
  console.log("Node", process.versions.node);
  const version = run("firebase", ["--version"], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
  }).trim();
  check(parseInt(version) >= 16, "Use Firebase CLI 16 or later");
  console.log("Firebase CLI", version);
  if (arg && command === "doctor") {
    load(arg);
    console.log("Catalog valid");
  }
}
async function prepare() {
  nodeVersion();
  run("npm", ["--prefix", "functions", "ci", "--ignore-scripts", "--no-fund"]);
  const { rootPin } = await import("../functions/src/apple.js");
  const response = await fetch(
    "https://www.apple.com/certificateauthority/AppleRootCA-G3.cer",
    { signal: AbortSignal.timeout(30000) },
  );
  const bytes = Buffer.from(await response.arrayBuffer());
  check(
    response.ok && createHash("sha256").update(bytes).digest("hex") === rootPin,
    "Unexpected Apple root certificate",
  );
  const path = "functions/AppleRootCA-G3.cer";
  writeFileSync(path + ".tmp", bytes, { flag: "wx" });
  renameSync(path + ".tmp", path);
  run("npm", ["--prefix", "functions", "test"]);
  run("npm", ["--prefix", "functions", "audit", "--omit=dev"]);
}
async function setup(upgrade) {
  doctor();
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const ask = async (s) => (await rl.question(s + " › ")).trim();
  try {
    const project = await ask("Dedicated Firebase project ID");
    check(projectOK(project), "Invalid project ID");
    const config = { project };
    if (!upgrade) {
      config.environment = await ask("Sandbox or Production");
      check(
        ["Sandbox", "Production"].includes(config.environment),
        "Invalid environment",
      );
      config.bundle = await ask("Bundle ID");
      config.appId = Number(await ask("Numeric App Store app ID"));
      config.issuer = await ask("Issuer UUID");
      config.keyId = await ask("In-App Purchase key ID");
      check(
        /^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/.test(config.bundle) &&
          Number.isSafeInteger(config.appId) &&
          config.appId > 0 &&
          uuid(config.issuer) &&
          /^[A-Z0-9]{10}$/.test(config.keyId),
        "Invalid Apple settings",
      );
      config.catalog = load(await ask("Catalog JSON path"));
      const path = realpathSync(
        await ask("Absolute .p8 path outside this repository"),
      );
      check(
        !path.startsWith(realpathSync(".") + "/") && path.endsWith(".p8"),
        "Store the .p8 outside this repository",
      );
      config.key = readFileSync(path, "utf8").trim();
      const key = createPrivateKey(config.key);
      check(
        key.asymmetricKeyDetails?.namedCurve === "prime256v1",
        "Expected an Apple P-256 private key",
      );
    }
    console.log(
      "This replaces ALL Firestore rules with deny-all and deploys revenueDawg in us-central1. Cloud billing applies.",
    );
    check(
      (await ask("Type the dedicated project ID to deploy")) === project,
      "Cancelled",
    );
    rl.close();
    await prepare();
    firebase(project, "firestore:databases:get", "(default)");
    if (!upgrade)
      run(
        "firebase",
        [
          "functions:secrets:set",
          "RD_SETTINGS",
          "--non-interactive",
          "--project",
          project,
          "--data-file",
          "-",
        ],
        {
          input: JSON.stringify(config),
          stdio: ["pipe", "inherit", "inherit"],
        },
      );
    firebase(
      project,
      "deploy",
      "--only",
      "firestore:rules,functions:revenueDawg",
    );
    const url =
      "https://us-central1-" + project + ".cloudfunctions.net/revenueDawg";
    await request("health", undefined, url);
    console.log(
      "Set the matching App Store Connect V2 notification URL to",
      url + "/v1/apple",
    );
  } finally {
    rl.close();
  }
}
async function request(path, body, base = process.env.RD_URL) {
  check(base, "Set RD_URL to the Cloud Function base URL");
  const url = new URL(base.replace(/\/+$/, "") + "/v1/" + path);
  check(
    !url.username &&
      !url.password &&
      !url.search &&
      !url.hash &&
      (url.protocol === "https:" ||
        (url.protocol === "http:" && url.hostname === "127.0.0.1")),
    "HTTPS required",
  );
  const headers = { "Content-Type": "application/json" };
  if (body) {
    let token = process.env.RD_TOKEN;
    if (!token && !process.stdin.isTTY) token = readFileSync(0, "utf8").trim();
    check(token, "Supply a Firebase ID token on stdin or in RD_TOKEN");
    headers.Authorization = "Bearer " + token;
  }
  const res = await fetch(url, {
    method: body ? "POST" : "GET",
    headers,
    body: JSON.stringify(body),
    redirect: "error",
    signal: AbortSignal.timeout(65000),
  });
  const data = await res.json();
  check(res.ok, res.status + " " + (data.error ?? "request_failed"));
  print(data);
}
async function main() {
  switch (command) {
    case "paywall-validate":
      return print(
        validatePaywall(
          JSON.parse(readFileSync(arg, "utf8")),
          load(extra ?? "catalog.local.json"),
        ),
      );
    case "paywall":
      return request("paywall", { placement: arg ?? "default" });
    case "paywall-get":
      return request("admin/paywall", { placement: arg ?? "default" });
    case "paywall-set": {
      const input = JSON.parse(readFileSync(arg, "utf8"));
      check(input && Array.isArray(input.variants), "Expected paywall JSON");
      return request("admin/set-paywall", input);
    }
    case "paywall-check": {
      const { checkPaywall } = await import("./paywall-check.mjs");
      check(
        !process.stdin.isTTY,
        "Pipe a JSON array of paywall counts to ./rd paywall-check",
      );
      const groups = checkPaywall(JSON.parse(readFileSync(0, "utf8")));
      print(groups);
      if (groups.some((g) => !["ok", "collecting"].includes(g.status)))
        process.exitCode = 2;
      return;
    }
    case "doctor":
      return doctor();
    case "prepare":
      return prepare();
    case "setup":
      return setup(false);
    case "upgrade":
      return setup(true);
    case "smoke":
      doctor();
      return run("node", ["functions/test/smoke.js"]);
    case "test":
    case "demo":
      doctor();
      return firebase(
        "demo-revenuedawg",
        "emulators:exec",
        "--only",
        "auth,firestore",
        command === "test"
          ? "npm --prefix functions run integration"
          : "node functions/test/demo.js",
      );
    case "health":
      return request("health");
    case "me":
      return request("entitlements", {});
    case "register":
      return request("customer", {});
    case "customer":
      return request("admin/customer", { customer: arg });
    case "reconcile":
      return request("admin/reconcile", { transaction: arg });
    case "transactions":
    case "events":
      return request("admin/" + command, {
        customer: arg === "-" ? undefined : arg,
        cursor: extra,
      });
    case "audit":
      return request("admin/audit", { cursor: arg });
    default:
      console.log(
        "RevenueDawg 0.1 · StoreKit infrastructure\n\n  ./rd doctor [catalog.json] | prepare | test | smoke | demo | setup | upgrade\n  ./rd health | register | me | paywall-check < counts.json\n  ./rd paywall [PLACEMENT] | paywall-get [PLACEMENT] | paywall-set FILE | paywall-validate FILE [CATALOG]\n  ./rd customer HASH | transactions [HASH|-] [CURSOR] | events [HASH|-] [CURSOR]\n  ./rd reconcile TRANSACTION_ID | audit [CURSOR]\n\nSee docs/v0.1 for credentials and deployment.",
      );
      if (command && command !== "help") process.exitCode = 2;
  }
}
main().catch((e) => {
  console.error(
    e.name === "Error" && e.status && !e.cmd
      ? e.message
      : e.cmd
        ? "Command failed. Check the output above."
        : (e.code ?? "Check configuration and network access."),
  );
  process.exitCode = 1;
});
