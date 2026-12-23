# HTTP API v1

The base URL is the deployed `revenueDawg` function without a trailing slash. All responses are JSON and carry `Cache-Control: no-store`. Use HTTPS and refuse redirects. Send `Content-Type: application/json` and a JSON object, even for empty queries. Maximum request body is 120,000 bytes. Compact JWS fields are limited to 100,000 characters.

Except for health and Apple notifications, send `Authorization: Bearer <Firebase ID token>`. Tokens belong to this deployment's project. The server verifies revocation and disabled accounts. Anonymous Firebase users have the same self-service permissions as signed-in users. A body parameter cannot select another customer's account on self-service routes. [Authentication and deployment](SETUP.md) · [Field reference](SCHEMA.md)

| Method and path | Body | Success (200) |
|---|---|---|
| GET /v1/health | None, public | status, version, environment. Configuration loaded. |
| POST /v1/customer | `{}` | Creates or returns stable customer hash, appAccountToken, environment and catalog. |
| POST /v1/entitlements | `{}` | Current snapshot for the verified UID. Register first. |
| POST /v1/transactions | `{"cursor":null}` | Page of this customer's transaction records. |
| POST /v1/verify | `{"signedTransaction":"…"}` | Verify StoreKit's JWS, fetch current Apple state, commit, return snapshot. |
| POST /v1/spend | `{"entitlement":"credits","amount":1,"key":"<UUID>"}` | Persisted receipt with key, entitlement, amount, balance at commit and spentAt. |
| POST /v1/apple | `{"signedPayload":"…"}` | Apple-signed V2 payload, no bearer token. Returns outcome. |

Use `appAccountToken` as a StoreKit purchase option. Only the server allocates it. Never treat it as authentication. For subscriptions the server projects the latest signed renewal for that original transaction, which may differ from the submitted ID. A successful verification acknowledges processing. Check the returned **entitlements** before unlocking anything.

A snapshot has the following shape. This illustrative response contains no real customer data.

```json
{
  "customer": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  "environment": "Sandbox",
  "asOf": 1800000000000,
  "entitlements": [
    {"id": "pro", "product": "example.pro.forever", "state": "active", "until": null}
  ],
  "subscriptions": [],
  "balances": [{"id": "credits", "balance": 9}]
}
```

A repeated spend with the same UUID and identical body (after UUID case normalization) returns the original receipt, even if the wallet has since changed. A mismatched retry fails. A fresh UUID denotes a new debit. Replaying a signed transaction can update its state from Apple but cannot add the same units twice.

Apple outcomes are `recorded`, `stale`, `duplicate`, `unbound`, `test` or `unhandled`. An unbound notification is recorded without granting access. Unsupported transaction-less notifications are acknowledged for inspection. Notification records are observations, not a complete chronological accounting log.

## Administrative calls

All routes below use POST and require recent nonanonymous authentication. The token and current Firebase user record must both authorize the operation. Use `rdReader: true` for read-only integrations. A stronger `rdAdmin: true` permits all five routes. See [role provisioning](SETUP.md#cli-and-operator-access).

| Path | Minimum claim | Body | Response |
|---|---|---|---|
| /v1/admin/customer | rdReader | `{"customer":"<64 lowercase hex>"}` | Snapshot |
| /v1/admin/transactions | rdReader | Optional customer and cursor | Page of transaction projections |
| /v1/admin/events | rdReader | Optional customer and cursor | Page of notification observations |
| /v1/admin/audit | rdAdmin | Optional cursor | Page of access records, potentially including the in-progress read |
| /v1/admin/reconcile | rdAdmin | `{"transaction":"1001"}` | Fresh Apple lookup of a known transaction. Returns outcome, customer and effective transaction ID. Cannot transfer ownership. |

Pages are `{"items":[…],"next":null}`. Supply the last returned non-null next as cursor, with the same filter. Each item includes its document key. Ordering is by **document ID**, ascending, at most 50 items per page. This is not time ordering or a stable snapshot across calls. Filtering by customer excludes unbound events. There are no endpoints to change balances, set premium flags, grant roles or transfer ownership arbitrarily.

## Errors

The API returns `{"error":"machine_code"}`. A gateway or runtime can also fail before the handler. Do not grant or finish on malformed responses.

| HTTP | Meaning and handling |
|---|---|
| 400, 405, 413, 415 | Missing fields, wrong method, untrusted Apple signature, unsupported product, body size or content type. Fix the request or configuration. |
| 401 | Missing or invalid Firebase session. Reauthenticate once. |
| 403 | owner_mismatch or admin_required. Check account and roles. Never silently rebind. |
| 404 | Unknown route, customer or transaction. Register before reading. |
| 409 | Unbound transaction, chain or transaction conflict, key reuse or insufficient funds. Investigate before a new attempt. |
| 503 | Configuration, verification, database or upstream failure. Retry transient errors with bounded exponential backoff and jitter. Preserve the same spend key. |

No third-party cookies, CORS dashboard, public Firestore queries or customer-selected writes are required. Keep privileged calls server-side.

## Google Play Sandbox

Only on the [experimental Android branch](../../android/README.md) with explicit Play settings. Both routes require a Firebase ID token and return 404 when disabled. The ordinary entitlements, transactions and audited admin reads are shared with Apple.

| Method and path | JSON body | Response |
| --- | --- | --- |
| POST /v1/play/customer | `{}` | Registers the UID. Returns customer, environment, packageName, obfuscatedAccountId and plans containing productId, basePlanId and catalogId. |
| POST /v1/play/verify | `{"purchaseToken":"<opaque Play token>"}` | Reads the Publisher API, checks the test purchase, owner and plan, commits the current state, acknowledges eligible purchases, then returns the shared snapshot. |

Use the returned obfuscatedAccountId in BillingFlowParams. Keep tokens out of logs, traces and query strings. Reject pending payments locally. A 400 indicates invalid or unsupported evidence, 403 means account mismatch, and 404 unknown_customer requires registration. Retry a 409 play_retry with a fresh verification. A 503 play_ack_pending may follow a successful ledger commit. Resubmit the same purchase with backoff. Other conflicts require investigation. Always read the returned entitlements to decide access.
