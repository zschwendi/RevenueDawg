# Optional custom dashboard prompt

RevenueDawg ships no web interface. Financial reporting stays in App Store Connect. If you already have an internal tool, give your agent this prompt with the [API contract](API.md) and [schema](SCHEMA.md).

```text
Build a read-only RevenueDawg support view inside my existing internal
application, using its conventions and access controls. Work in a separate
branch. Leave RevenueDawg, Firestore rules, hosting and deployments untouched.
Start with local synthetic fixtures. Require a named, recently authenticated
operator with the rdReader claim. Through my trusted server, call only the
documented v1/admin/customer, v1/admin/transactions and v1/admin/events POST
endpoints. Keep ID tokens out of the browser, logs and repository. Preserve
the operator identity for audit. Handle reauthentication and denial explicitly.
Support lookup by customer hash, current entitlements, balances, subscription
expiry and grace, paginated transactions, and notification outcomes. Treat
cursors as opaque, distinguish Sandbox and Production, minimize personal data,
and explain empty, partial, stale and failed results. Never infer proceeds,
MRR, churn or conversion from these records. Link to App Store Connect for
financials. Do not grant admin rights, call reconciliation, query Firestore
directly or add write controls. Test authorization, pagination, expiry, refunds
and account switching, then show me the diff and verification results.
```
