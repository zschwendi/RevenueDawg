# Security policy

RevenueDawg 0.1 is a developer preview. Security fixes target main. There is no supported production release yet.

## Report privately

Use [GitHub's private vulnerability reporting form](https://github.com/zschwendi/RevenueDawg/security/advisories/new) when available. If the form is unavailable, open a public issue requesting a private contact channel **without vulnerability details**. Share a minimal synthetic reproducer, revision, affected platform, expected behavior and observed impact privately. Exclude keys, ID tokens, personal information, real transactions and production logs. Rotate exposed credentials immediately.

## Boundaries

- Apple JWS verification uses the official server library with online certificate checks, a pinned Apple G3 root and a fixed Sandbox or Production target. The server fetches current transaction and subscription state. The local test issuer is trusted only by the test harness. Apple outages may delay delivery.
- Firestore is authoritative. Every client request except health and signed Apple callbacks requires a verified Firebase session. The server resolves the UID, binds a random account token, and locks original transaction ownership. Direct Firestore access is denied for all client users.
- The API is exposed to the internet. Operators must control IAM, secure deployment credentials, monitor abuse and costs, protect Auth sign-up, review service accounts, implement appropriate rate limits, and plan key rotation and incident response. The instance cap is not a budget or rate limit. Local access hints are never sufficient for protected server actions.
- [Offline cold starts](docs/v0.1/SDK.md#offline-cold-starts) are optional. The device clock, local Auth state and cached purchase information can be stale. A local hint can expose local features until its cutoff. Never use it to authorize server requests or spend credits. Require online access when that delay is unacceptable.
- [Remote paywall publishing](docs/v0.1/REMOTE-PAYWALL.md) allows an administrator to change customer-facing copy. Review claims and offer eligibility before publishing. Keep prices, legal URLs and checkout logic under app and StoreKit control. Review who has `rdAdmin` before upgrading.
- Authenticated admin operations have application-level audit logging. Use restricted named accounts, MFA, short sessions and provider audit logs. IAM administrators can bypass database rules and alter application logs. The operator owns retention, backups and verified deletion.
- No implicit cross-account transfer, Family Sharing, legacy import, partial-refund allocation, automatic consumption reporting or unattended reconciliation. Revoked purchases are treated as full removals. The ledger can lag Apple after a missed notification until a subsequent verify or reconcile. Never use it as a financial statement.

## Review status

Local and CI testing use synthetic signed data. No live Apple or paid Firebase deployment has been certified. The official Apple Node library 4.0.0 brings in jsrsasign 11.1.5, which npm marks as unmaintained. Monitor upstream, review changes and repeat dependency scans. A clean advisory scan is not an independent audit. Complete the [release checklist](docs/v0.1/VERIFY.md) before relying on this implementation.
