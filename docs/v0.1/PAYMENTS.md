# What happens between Buy and Unlock?

A purchase can arrive through the buy button, the StoreKit update stream and an App Store notification. The customer should get one purchase. A later refund should still be able to change it.

## Four different identifiers

| Identifier | Job | Why it matters |
|---|---|---|
| Firebase UID | Identify the signed-in customer | Derive identity from a verified token. Ignore caller-supplied customer selectors on self-service routes. |
| appAccountToken | Bind a StoreKit purchase to a server-issued UUID | A signed sale must point back to the same owner. Preserve it when linking an anonymous user. |
| originalTransactionId | Identify a purchase family | Renewals keep the same owner as the original purchase. A different signed-in user cannot claim it by restoring. |
| transactionId | Identify one sale or paid renewal | Repeated submissions update one record. The next renewal can have its own transaction. |

A **notificationUUID** identifies a delivery event. Two different events may describe the same transaction. A **spend UUID** identifies one intended debit. Neither should replace the StoreKit transaction ID.

## Walk one purchase through the code

1. [Swift](../../Sources/RevenueDawg/RevenueDawg.swift) calls /v1/customer. The server creates a random UUID and reverse binding in one transaction. Swift passes the UUID through StoreKit's purchase options.
2. StoreKit returns a verified transaction. The app sends the signed representation to /v1/verify. It sends no trusted credit amount or premium flag. If the connection drops, the transaction stays unfinished.
3. The [HTTP handler](../../functions/src/http.js) verifies Firebase identity and the [Apple adapter](../../functions/src/apple.js) checks the signature, certificate chain, bundle and environment. The server looks up current Apple state. For subscriptions it matches the original family and checks signed transaction and renewal data.
4. The [model](../../functions/src/model.js) resolves an exact catalog product. The [ledger](../../functions/src/ledger.js) checks binding and owner in Firestore, reads the prior state, then updates the sale and grant or wallet atomically. Retrying a database transaction must never make another Apple purchase or send external fulfillment.
5. The client finishes after acknowledgment. The returned entitlements, including their deadlines, determine access. A processed transaction can be expired or revoked.
6. Notifications enter through /v1/apple. The server verifies the envelope and included signed information. It asks Apple for current state again, then records event and transaction together. An old event cannot automatically resurrect an earlier grant. If upstream state lags signed evidence, some requests return a retryable 503.

## Reproduce the arithmetic

For a 10-unit consumable the credit delta is the newly verified effective units minus the previously recorded effective units. A real downstream action also needs a durable fulfillment record keyed by the spend UUID.

| Event | Change | Balance |
|---|---:|---:|
| Verified purchase | +10 | 10 |
| Client retries and Apple delivers the same sale | 0 | 10 |
| Spend seven units | −7 | 3 |
| Retry the same spend key | 0 | 3 |
| Apple confirms a full refund | −10 | −7 |
| Duplicate refund | 0 | −7 |

Debt is deliberate. Clamping the balance to zero would silently forgive previously spent units. A verified reversal can restore the original credit once. Never use this operational balance as a proceeds report. See the [emulator cases](../../functions/test/api.emulator.js) and run `./rd test`.

## Subscription access and recurring credits

The access question is whether there is a valid, non-revoked grant **now**. A cancellation can leave the current period paid through its end. A signed grace deadline extends access only through that deadline. A billing retry without grace does not unlock anything. A refund of an older period must not remove an unrelated current grant.

An app that gives subscribers a monthly allowance has a second question. Has this particular period already paid out? RevenueDawg 0.1 handles subscription access and separately purchased consumables. It does **not** automatically mint a recurring allowance. For an extension, make allowance policy explicit per product and version. Give each verified renewal one deposit record, keyed by the effective signed transaction ID. Keep trial eligibility and use separate from renewal eligibility. Read the deposit marker and make the matching wallet change in the same server transaction. A plan preference change, a restore and another notification about the same period must each add zero units. Define refund, upgrade and debt behavior and test missing periods before enabling a policy. Current-status lookups alone cannot reconstruct missed history.

## If you are replacing an older backend

A common older design posts a base64 receipt to a [Firebase callable](https://firebase.google.com/docs/functions/callable), looks for the furthest expiration date and stores a per-user Boolean. An authenticated caller is only half of the proof. The sale must also belong to that user and to a supported product. Apple's [receipt verification guidance](https://developer.apple.com/documentation/appstorereceipts/verify-receipt) describes signed transaction and server API alternatives. This project uses V2 signed notifications and the official [Apple server library](https://github.com/apple/app-store-server-library-node).

Do not copy old client-writable transaction markers into a trusted ledger. Reconcile the evidence on a trusted server, keep existing access for unresolved purchases, and move one cohort at a time. Protect the recovery path before switching callbacks. See [migration](MIGRATION.md) and [Firebase setup](FIREBASE.md).
