import { readFileSync, writeFileSync, rmSync, mkdtempSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { generateKeyPairSync, X509Certificate, sign } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SignedDataVerifier } from "@apple/app-store-server-library";
import { provider } from "../src/apple.js";
import { validateCatalog } from "../src/model.js";

export const config = {
  environment: "Sandbox",
  bundle: "example.revenuedawg",
  appId: 123456789,
  catalog: validateCatalog(
    JSON.parse(
      readFileSync(new URL("../../catalog.example.json", import.meta.url)),
    ),
  ),
};
export function transaction(token, changes = {}) {
  return {
    bundleId: config.bundle,
    environment: config.environment,
    productId: "example.pro.forever",
    type: "Non-Consumable",
    appAccountToken: token,
    transactionId: "1001",
    originalTransactionId: "1001",
    inAppOwnershipType: "PURCHASED",
    purchaseDate: Date.now() - 5000,
    signedDate: Date.now(),
    ...changes,
  };
}

// Ephemeral, purpose-built test CA. No certificate, private key or test verifier ships in Functions.
function chain() {
  const dir = mkdtempSync(join(tmpdir(), "rd-test-"));
  const execute = (...args) =>
    execFileSync("openssl", args, { cwd: dir, stdio: "pipe" });
  function make(label, parent, extension) {
    const { privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
    const key = label + ".key",
      cert = label + ".crt";
    writeFileSync(
      join(dir, key),
      privateKey.export({ type: "pkcs8", format: "pem" }),
      { mode: 0o600 },
    );
    writeFileSync(join(dir, "ext"), extension);
    execute(
      "req",
      "-new",
      "-key",
      key,
      "-subj",
      "/CN=RD test " + label,
      "-out",
      "in.csr",
    );
    execute(
      "x509",
      "-req",
      "-in",
      "in.csr",
      "-extfile",
      "ext",
      "-days",
      "1",
      "-out",
      cert,
      ...(parent
        ? ["-CA", parent + ".crt", "-CAkey", parent + ".key", "-CAcreateserial"]
        : ["-signkey", key]),
    );
    return {
      privateKey,
      raw: new X509Certificate(readFileSync(join(dir, cert))).raw,
    };
  }
  try {
    const root = make("root", null, "basicConstraints=critical,CA:TRUE");
    const issuing = make(
      "issuing",
      "root",
      "basicConstraints=critical,CA:TRUE\n1.2.840.113635.100.6.2.1=DER:05:00",
    );
    const leaf = make(
      "leaf",
      "issuing",
      "basicConstraints=CA:FALSE\n1.2.840.113635.100.6.11.1=DER:05:00",
    );
    const encode = (value) =>
      Buffer.from(JSON.stringify(value)).toString("base64url");
    const header = encode({
      alg: "ES256",
      x5c: [leaf, issuing, root].map((k) => k.raw.toString("base64")),
    });
    return {
      root: root.raw,
      jws(value) {
        const data = header + "." + encode(value);
        return (
          data +
          "." +
          sign("sha256", Buffer.from(data), {
            key: leaf.privateKey,
            dsaEncoding: "ieee-p1363",
          }).toString("base64url")
        );
      },
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
export function fixture() {
  const { root, jws } = chain();
  const db = new Map();
  const client = {
    async getTransactionInfo(id) {
      return { signedTransactionInfo: jws(db.get(id).sale) };
    },
    async getAllSubscriptionStatuses(id) {
      const { sale, status, renewal, latest } = db.get(id);
      return {
        data: [
          {
            lastTransactions: [
              {
                originalTransactionId: sale.originalTransactionId,
                status,
                signedTransactionInfo: jws(latest ?? sale),
                signedRenewalInfo: jws(renewal),
              },
            ],
          },
        ],
      };
    },
  };
  return {
    db,
    jws,
    apple: provider(
      new SignedDataVerifier([root], false, "Sandbox", config.bundle),
      client,
    ),
  };
}
