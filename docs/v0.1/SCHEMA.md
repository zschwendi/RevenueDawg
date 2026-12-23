# Firestore schema v1

Every path below is relative to `revenueDawg/{Sandbox|Production}/`. The environment is fixed by the deployed secret. The parent is a namespace and need not have fields. Use a separate project for each app and environment. The default database is server-only. Rules deny every direct client read and write, including operators with custom claims. The Admin SDK uses IAM.

IDs from Apple are decimal **strings**. Dates are integer Unix milliseconds. A question mark denotes a nullable value. Firebase UIDs are mapped to lowercase SHA-256 of their UTF-8 bytes. Hashes and account tokens are pseudonymous personal data.

| Document | Fields and invariant |
|---|---|
| customers/{hash} | token (random UUID), createdAt. The customer and reverse binding are created atomically. |
| bindings/{token} | customer hash. A signed token must resolve to the same customer in both directions. |
| chains/{original} | customer, type. First verified purchase locks the owner and type. |
| transactions/{id} | Transaction fields below plus customer and updatedAt. Latest accepted version of that transaction. |
| customers/{hash}/grants/{original} | Latest accepted non-consumable or subscription projection for that chain. Same transaction fields. |
| customers/{hash}/balances/{entitlement} | id, balance (signed integer). A refund after consumption can create debt. |
| customers/{hash}/spends/{uuid} | key, entitlement, amount, balance, spentAt. Repeated keys return this original receipt. |
| events/{notificationUUID} | id, type, subtype?, signedAt, receivedAt, outcome. Optional source (original notification transaction ID), transaction (projected ID), customer. |
| audit/{autoId} | actor hash, action, target? (customer hash or transaction ID), at, result, optional completedAt. |

## Transaction fields

| Keys | Meaning |
|---|---|
| id, original, environment | Effective Apple transaction, original chain and configured environment. |
| product, type, entitlement | Exact product ID, catalog type (subscription, nonConsumable or consumable), mapped access or credit name. |
| purchasedAt, signedAt, renewalSignedAt? | Purchase time, signed transaction time and signed renewal time. |
| state | active, grace, expired, billingRetry, revoked or upgraded. |
| expiresAt?, graceUntil?, revokedAt? | StoreKit dates. Grace is populated when Apple reports the grace state. |
| autoRenew?, billingRetry | Numeric Apple renewal flag and Boolean retry flag. Turning renewal off alone does not end paid access. |
| quantity, units | Purchased quantity and total credit units. Unlocks carry zero units. |
| priceMilliunits?, currency? | Optional Apple-signed product price and currency. No exchange conversion, proceeds, commissions, tax or financial estimates. |

## Reading current access

Select active or grace grants. Active subscriptions require an unexpired expiresAt. Grace requires an unexpired graceUntil. A lifetime grant has no expiry. Multiple grants for one entitlement resolve to the longest current access, with lifetime taking precedence. Snapshot entitlements include id, product, state and until. Subscriptions also expose the latest chain projections, whose stored states can age. Evaluate access with time at each read.

A single Firestore transaction checks ownership, updates the sale and its projection or wallet, and records the notification when applicable. For a repeated sale the credit delta equals new effective units minus old effective units. Replays cannot inflate a wallet. Newer purchases supersede older purchases in the same chain. On a matching transaction older signed evidence is ignored and ties prefer removal over granting. The Apple adapter requests current server state when processing signed client or webhook input. No client-supplied status is authoritative.

## Operations and retention

Authenticated admin calls write a started or denied record before access. Success and failure update that record. An interrupted call can leave started even if its ledger write committed. Inspect state before retry. The log is application-level, not tamper-proof against IAM administrators. Maintain separate provider audit logs. Tokens, private keys and compact JWS payloads do not belong in Firestore.

Preserve binding, ownership and deduplication records across restores. Deleting a spend, transaction or notification marker can allow replay. Plan retention, account deletion and recovery with the operator's privacy and accounting obligations. There is no automatic data erasure, archival or backfill job. Snapshot reads scale with the number of grant chains and balances for one customer. Review indexes and cost before high-volume use.

## Google Play Sandbox

The [Android experiment](../../android/README.md) reuses the same customer, bindings, chains, transactions and grants under Sandbox. The Play account identifier is lowercase SHA-256 of UTF-8 `play-account:` followed by the customer's random UUID. It is not a credential. The client receives only the derived value from Play registration.

For Play, both id and original are `gp-` followed by the first 60 hex characters of SHA-256 over UTF-8 `packageName:purchaseToken`. The purchase token and order ID are never stored. Each row represents the latest verified subscription status per purchase token, not a financial history of orders.

| Fields | Meaning |
| --- | --- |
| store, playProduct, basePlan, playState | `play`, actual Play product, base plan and Publisher subscription state. The ordinary product field holds the mapped catalog ID. |
| revision, checkedAt | Sequential local revision and server check time in milliseconds. If another request updates this token during lookup, the caller must retry. |
| purchasedAt, expiresAt, graceUntil | Play start and expiry times. Grace uses the current expiry. |
| state, billingRetry, autoRenew | active includes canceled but still paid access, grace, billingRetry for hold, paused or expired. Renewal is 0 or 1. |
| signedAt, renewalSignedAt, revokedAt, priceMilliunits, currency | Null on Play. The source is an authenticated API read. No Apple signature or financial estimate is implied. |
