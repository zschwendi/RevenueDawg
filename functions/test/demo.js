import { local } from "./local.js";
import { transaction, config } from "./fixture.js";
import { randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
const ctx = await local();
const { post, user, jws, db } = ctx;
try {
  const admin = await user(true),
    buyer = await user();
  async function cli(...args) {
    const { stdout } = await promisify(execFile)("./rd", args, {
      env: { ...process.env, RD_URL: ctx.base, RD_TOKEN: admin },
    });
    return JSON.parse(stdout);
  }
  const { appAccountToken, customer } = await post("customer", buyer);
  const sale = transaction(appAccountToken);
  db.set(sale.transactionId, { sale });
  console.log("RevenueDawg   /   LOCAL EMULATORS   /   SYNTHETIC PURCHASE");
  console.log("");
  const access = async () =>
    (await cli("customer", customer)).entitlements
      .map((g) => g.id)
      .join(", ") || "none";
  console.log("01   Register customer       access: " + (await access()));
  await post("verify", buyer, { signedTransaction: jws(sale) });
  console.log("02   Verify StoreKit JWS     access: " + (await access()));
  await post("verify", buyer, { signedTransaction: jws(sale) });
  console.log(
    "03   Replay purchase         transactions: " +
      (await cli("transactions", customer)).items.length,
  );
  const refund = {
    ...sale,
    revocationDate: Date.now(),
    signedDate: Date.now(),
  };
  db.set(sale.transactionId, { sale: refund });
  const event = {
    signedPayload: jws({
      notificationUUID: randomUUID(),
      notificationType: "REFUND",
      signedDate: Date.now(),
      data: {
        environment: "Sandbox",
        bundleId: config.bundle,
        signedTransactionInfo: jws(refund),
      },
    }),
  };
  await post("apple", null, event);
  console.log("04   Process refund          access: " + (await access()));
  console.log(
    "05   Retry notification      " +
      (await post("apple", null, event)).outcome,
  );
  console.log(
    "06   Inspect admin audit     " +
      (await cli("audit")).items.filter((e) => e.result === "ok").length +
      " completed reads",
  );
} finally {
  await ctx.close();
}
