![RevenueDawg. Your revenue. Your infrastructure. Your rules.](assets/banner.png)

**Self-hosted subscriptions, SwiftUI paywalls and in-app purchases for Apple apps. Zero revenue share.**

Source available under [MIT + NO CLAUDE (MITNC-1.0)](LICENSE). Section 2 excludes Anthropic and related parties. Independent developers can choose their own tools.

Install a Swift package. Run the verifier in your Firebase project. Keep the transaction ledger and entitlements in your Firestore database. Use App Store Connect for financial reporting.

[Quick start](#try-it-locally) · [Let your agent install it](#let-your-agent-install-it) · [HTTP API](docs/v0.1/API.md) · [Schema](docs/v0.1/SCHEMA.md) · [Swift](docs/v0.1/SDK.md) · [Security](SECURITY.md)

> **Developer preview · 0.1** — Tested with synthetic signed payloads and local Firebase emulators. Live App Store purchases, production deployment, and independent security review are outstanding. Apple and cloud provider fees still apply.

## Try it locally

You need Node 24 LTS, Firebase CLI 16, JDK 25, and OpenSSL. No Apple account, signing key or cloud project is needed for this demo.

```sh
git clone https://github.com/zschwendi/RevenueDawg.git
cd RevenueDawg
./rd prepare
./rd demo
```

![CLI replay of a synthetic purchase, duplicate and refund in the local Firebase emulators](assets/demo.gif)

The demo signs test fixtures with a short-lived local certificate chain, runs them through Apple's verification library, and uses Firebase Auth and Firestore emulators. The deployed verifier accepts only Apple's pinned root. [Reproduce the checks](docs/v0.1/VERIFY.md).

## What you get

- **Swift 6 and StoreKit 2.** Consumables, lifetime unlocks, auto-renewable subscriptions, unfinished delivery, restore and configurable offerings. No third-party Swift dependencies.
- **A native paywall you can edit in Xcode.** Choose your benefits, plans and colors. StoreKit provides the localized price and billing period. The optional [SwiftUI example](Examples/Store/Paywall.swift) includes purchase and restore controls. [Customize it](docs/v0.1/SDK.md#native-paywall).
- **One HTTPS function.** Apple's server API confirms signed transactions. V2 notifications drive renewals, grace, billing retry, expiration, refunds and revocations.
- **A ledger you control.** Atomic credits and spends, idempotency keys, per-customer purchase history and current access. Anonymous users can link a sign-in provider while keeping their Firebase UID.
- **Administration from the terminal.** Inspect a customer, review events, reconcile a transaction with Apple, or inspect audited operator activity. No dashboard or web hosting.

```mermaid
flowchart LR
  S[Swift app] -->|Firebase ID token + signed purchase| F[HTTPS function]
  A[App Store] -->|V2 notification| F
  F -->|Verify and fetch current status| A
  F -->|Atomic updates| D[(Firestore)]
  C[Operator CLI] -->|Audited requests| F
```

## How the backend works

What happens if someone buys 10 credits, spends 7, then gets a refund? The wallet goes to −7. Replaying the same purchase or refund changes nothing. [Follow the transaction from StoreKit to Firestore](docs/v0.1/PAYMENTS.md).

### Connect your app

[Set up Firebase from scratch](docs/v0.1/FIREBASE.md) · [Review operator permissions](docs/v0.1/SETUP.md#cli-and-operator-access)

This checkout contains the server implementation and deployment instructions. It has no preset cloud project. The local demo runs without connecting to a developer's Firebase backend.

1. Prepare a **dedicated** Firebase project with Auth, billing and a default Firestore database. The included rules deny **all** client access in that database. Use separate projects for Sandbox and Production.
2. Copy [the catalog](catalog.example.json) to `catalog.local.json`, set real product IDs, then run `./rd doctor catalog.local.json` and `./rd setup`. Follow [the setup guide](docs/v0.1/SETUP.md) to connect App Store Connect.
3. Add this repository through Swift Package Manager and pin the revision you tested. Pass your active user's Firebase ID token through a closure. [Integrate purchases, restoration and sign-out](docs/v0.1/SDK.md).

```swift
let store = try RevenueDawg(endpoint: functionURL, environment: .sandbox, uid: uid) {
    let user = try await activeFirebaseUser()
    return (user.uid, try await user.getIDToken())
}
let offers = try await store.products()
let access = try await store.refresh()
```

## Let your agent install it.

Copy this into Codex or your preferred coding agent.

```text
Integrate https://github.com/zschwendi/RevenueDawg into my Apple app on a
new branch. Read its AGENTS.md and docs/v0.1 first. Inventory my existing
purchase flow, customers, Firebase Auth and product IDs without printing
credentials or modifying production. Pin the revision, run ./rd prepare,
./rd test, ./rd smoke and swift test. Use a dedicated Sandbox Firebase project
only. Show the exact deployment target, billing implications, rule replacement
and migration plan for approval before deploying. Keep the .p8 outside Git
and let me enter its path locally. Connect the SDK to the active UID, keep
one StoreKit listener, finish only acknowledged purchases, retry unfinished
deliveries, handle restore and clear state on sign-out. Preserve existing
access and leave the old provider operational until parity is proven. Test
renewals, revocations and account switching. Report evidence, remaining
manual steps, rollback instructions and any live checks you could not run.
```

## Where it fits

| | RevenueDawg | [RevenueCat](https://www.revenuecat.com/pricing/) | [StoreKit 2 directly](https://developer.apple.com/storekit/) |
|---|---|---|---|
| Operations | Your Firebase project | Managed service | Your app and any backend you build |
| Licensing and fees | MITNC-1.0, no project fee. You pay provider costs | Free and paid plans. Check current pricing | Apple developer terms and applicable fees |
| Stores | Apple | Multiple stores | Apple |
| Financial reporting | App Store Connect | Hosted analytics available | App Store Connect |
| Entitlement service | Included, self-hosted | Included, managed | Implement your own if needed |

RevenueDawg has no hosted account, subscription or usage meter. The reference deployment depends on Firebase and Apple's services. Operators own monitoring, billing, incident response and data protection. There is no automatic import of unbound purchases.

[Migration](docs/v0.1/MIGRATION.md) · [Build your own dashboard](docs/v0.1/CUSTOM.md) · [Roadmap](ROADMAP.md) · [Contributing](CONTRIBUTING.md) · [MIT + NO CLAUDE license](LICENSE)
