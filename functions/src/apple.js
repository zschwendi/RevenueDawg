import {
  AppStoreServerAPIClient,
  SignedDataVerifier,
  VerificationException,
  VerificationStatus,
} from "@apple/app-store-server-library";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { check, Fault, numeric, uuid } from "./model.js";

export const rootPin =
  "63343abfb89a6a03ebb57e9b3f5fa7be7c4f5c756f3017b3a8c488c3653e9179";
export function apple(config) {
  check(
    ["Production", "Sandbox"].includes(config.environment) &&
      Number.isSafeInteger(config.appId) &&
      config.appId > 0,
    "bad_settings",
    503,
  );
  const root = readFileSync(new URL("../AppleRootCA-G3.cer", import.meta.url));
  check(
    createHash("sha256").update(root).digest("hex") === rootPin,
    "bad_root",
    503,
  );
  const verifier = new SignedDataVerifier(
    [root],
    true,
    config.environment,
    config.bundle,
    config.appId,
  );
  const client = new AppStoreServerAPIClient(
    config.key,
    config.keyId,
    config.issuer,
    config.bundle,
    config.environment,
  );
  return provider(verifier, client);
}
async function verified(promise) {
  try {
    return await promise;
  } catch (e) {
    if (
      e instanceof VerificationException &&
      e.status !== VerificationStatus.RETRYABLE_VERIFICATION_FAILURE
    )
      throw new Fault(400, "invalid_apple_signature");
    throw new Fault(503, "verification_unavailable");
  }
}
export function provider(verifier, client) {
  const decode = (raw) => verified(verifier.verifyAndDecodeTransaction(raw));
  return {
    decode,
    async notification(raw) {
      const n = await verified(verifier.verifyAndDecodeNotification(raw));
      check(
        uuid(n.notificationUUID) &&
          typeof n.notificationType === "string" &&
          Number.isSafeInteger(n.signedDate),
        "bad_notification",
      );
      const event = {
        id: n.notificationUUID.toLowerCase(),
        type: n.notificationType,
        subtype: n.subtype ?? null,
        signedAt: n.signedDate,
      };
      if (!n.data?.signedTransactionInfo) return { event };
      const hint = await decode(n.data.signedTransactionInfo);
      if (n.data.signedRenewalInfo) {
        const r = await verified(
          verifier.verifyAndDecodeRenewalInfo(n.data.signedRenewalInfo),
        );
        check(
          r.originalTransactionId === hint.originalTransactionId,
          "renewal_mismatch",
        );
      }
      return { hint, event };
    },
    async current(id) {
      check(numeric(id));
      const result = await client.getTransactionInfo(id);
      const sale = await decode(result.signedTransactionInfo);
      check(
        sale.transactionId === id && numeric(sale.originalTransactionId),
        "wrong_transaction",
      );
      if (sale.type !== "Auto-Renewable Subscription") return [sale];
      const response = await client.getAllSubscriptionStatuses(id);
      const matches = response.data
        ?.flatMap((group) => group.lastTransactions ?? [])
        .filter(
          (item) => item.originalTransactionId === sale.originalTransactionId,
        );
      check(matches?.length === 1, "missing_subscription", 503);
      const item = matches[0];
      const latest = await decode(item.signedTransactionInfo);
      check(
        latest.originalTransactionId === sale.originalTransactionId &&
          latest.type === sale.type &&
          latest.appAccountToken?.toLowerCase() ===
            sale.appAccountToken?.toLowerCase(),
        "wrong_chain",
        409,
      );
      const renewal = await verified(
        verifier.verifyAndDecodeRenewalInfo(item.signedRenewalInfo),
      );
      return [latest, item.status, renewal];
    },
  };
}
