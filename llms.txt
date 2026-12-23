# RevenueDawg contributor and integration guide

RevenueDawg 0.1 is source-available Apple purchase infrastructure under MITNC-1.0. The API and Swift package are the product. Leave reporting to App Store Connect. Keep dashboards, web hosting and extra client dependencies out of this repository.

## Map

- Sources/RevenueDawg contains the Swift 6 StoreKit 2 actor, Codable models and session-limited cache. Examples/Store and Examples/Inspect use the local package.
- functions/src/index.js is the sole Firebase HTTPS entry point. http.js handles Firebase identity, authorization and request dispatch. apple.js verifies signed Apple data and reads the App Store Server API. model.js validates catalog, normalizes data and evaluates access. ledger.js owns atomic state, deduplication and audit records.
- rd and cli/main.mjs handle setup and operations. firebase.json and firestore.rules target a dedicated project. functions/test is excluded from deployment.
- Read docs/v0.1/FIREBASE.md, PAYMENTS.md, SETUP.md, SDK.md, API.md, SCHEMA.md, MIGRATION.md, VERIFY.md and CUSTOM.md in this checkout. SECURITY.md lists risks and release gates.

## Start and test

Use Node 24.12+ within 24 LTS, Firebase CLI 16.0.1, JDK 25, OpenSSL 3 and an Apple Swift 6 toolchain. Run from repository root.

```sh
./rd doctor catalog.example.json
./rd prepare
./rd test
./rd smoke
./rd demo
swift test
swift build --package-path Examples
cli/build-apple.sh
```

Tests use the demo project and loopback only. Prepare installs the locked backend, fetches the pinned public root, runs unit tests and npm audit. Test runs authenticated emulator flows with synthetic Apple responses. Smoke exercises the actual Firebase function with dummy secrets. Never make a live purchase to satisfy CI. Keep the SDK dependency-free. Review lockfile changes and scan the complete staged diff for secrets before pushing.

## Installation and credentials

Inspect the existing app without changing deployment or disabling its purchase path. Pin a tested revision. Use a fresh Firebase project per Apple bundle and environment, with Auth, billing and default Firestore already provisioned. Copy catalog.example.json to catalog.local.json. Map product IDs to stable grants and offerings. Validate via ./rd doctor catalog.local.json. Never remove historical mappings required for restores.

Before running ./rd setup, identify the exact target and obtain authorization for billing, deny-all Firestore rule replacement and deployment. The operator enters the In-App Purchase .p8 path locally. Do not copy the key, Firebase credentials, account tokens, raw signed envelopes or production data into Git, logs or chat. Setup provisions RD_SETTINGS in Secret Manager and deploys Firestore rules and the revenueDawg function. Configure the matching App Store Connect V2 /v1/apple URL and test the signed callback. Use ./rd upgrade only after backup and testing. Do not claim production acceptance from emulator results.

## Integrate Swift

Import RevenueDawg via SPM. Construct the actor with the trusted HTTPS endpoint, matching environment, UID and fresh Firebase token closure. Call customer() to register. Start one retained listen task and retryUnfinished() at launch. Display localized products from products(offering:). Use purchase with the server token. visionOS supplies the SwiftUI scene purchase action. Only submit verified transactions and finish after server acknowledgment. Restore on a user gesture, surface unresolved IDs, refresh on foreground and cancel the listener on sign-out. Clear cached UI when UID changes. The offline cache is only a hint. For protected resources check current server access. Persist a UUID for each intended debit and reuse it on retries.

## Non-negotiable boundaries

- Never trust client purchase flags, identity arguments or a locally decoded JWS. Verify Apple signatures, bundle, environment, transaction family, catalog, owner and fresh server state. Never enable local Apple test trust in production.
- Preserve Firebase UID when linking a guest. Reject unbound or conflicting chains. Do not auto-transfer historical identities, merge accounts by email or turn exports into grants.
- Keep duplicate handling and balance or grant changes in one Firestore transaction. Test concurrent delivery, late refunds, reversals, billing retry, grace and exact expiry. Never allow client Firestore access.
- Require fresh role-bearing nonanonymous Firebase authentication and current claims. Record administrative access before acting. Keep read-only rdReader integrations separate from rdAdmin reconciliation. Scope credentials by project. Never weaken authorization to debug.
- For RevenueCat migration, keep historical access intact and preserve one transaction finisher. Review current entitlement parity, notification routing and rollback. Tokenless and third-party purchases need a separately verified migration plan.

## Recovery and handoff

On 401 reauthenticate. For 403 verify project, UID, sign-in age and claims. For 409 inspect owner or idempotency conflicts. For 503 check secret binding, root pin, Apple access and Firebase health, then retry transient failures with backoff. Use ./rd health, customer, transactions, events and audit before any authorized reconcile. Never delete bindings or ledger rows to clear an error. Report exact revisions, tests run, unsupported states, remaining costs and manual configuration.
