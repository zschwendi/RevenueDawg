![RevenueDawg · Self-hosted subscriptions and paywalls · 0% revenue share](assets/banner.png)

# Cut the cost of running app subscriptions

**RevenueDawg gives Apple developers a SwiftUI paywall, StoreKit 2 purchases and a subscription backend they can run in their own Firebase project.** No monthly RevenueDawg bill. No percentage of your sales.

[Try the demo](#try-it-locally) · [Install with your agent](#let-your-agent-install-it) · [Swift SDK](docs/v0.1/SDK.md) · [HTTP API](docs/v0.1/API.md) · [Firestore schema](docs/v0.1/SCHEMA.md) · [Security](SECURITY.md)

## What could you save?

Say your app earns **$10,000 a month** and a service charges **1%** on that full amount. That’s **$100 each month** or **$1,200 a year** in fees you could put toward your app.

| Monthly revenue subject to the fee | Example fee at 1% | RevenueDawg fee | Annual fee avoided |
| ---: | ---: | ---: | ---: |
| $5,000 | $50 | $0 | $600 |
| $10,000 | $100 | $0 | $1,200 |
| $50,000 | $500 | $0 | $6,000 |

These examples assume 12 equal months. To estimate **net savings**, start with your actual provider invoice and subtract the extra [Firebase costs](https://firebase.google.com/pricing), maintenance and migration work. Store fees still apply. If your current plan is free, self-hosting can cost more.

> **Developer preview.** This code uses [MIT + NO CLAUDE](LICENSE), a source-available license with an Anthropic exclusion. Tests use synthetic purchases and Firebase emulators. Live store testing, production validation and an independent security review are still ahead.

## Your paywall lives in Xcode

<img src="assets/paywall.png" align="right" width="224" alt="White and blue SwiftUI paywall with monthly and lifetime choices, localized prices and restore purchases">

**Start with [the native paywall](Examples/Store/Paywall.swift).** Change the headline, benefits, colors and plan order. StoreKit supplies the price and billing period. The image uses sample prices.

**Test a different paywall without shipping a new build.** Once the integration is in your app, [publish JSON variants](docs/v0.1/REMOTE-PAYWALL.md) for copy, layout and offering. Compare renders and purchases in your own analytics. A single CLI command restores the built-in layout.

**Open offline.** [Opt in to cold starts](docs/v0.1/SDK.md#offline-cold-starts) for returning customers. The SDK checks a recent server grant against verified StoreKit purchases on the same account.

**Keep checkout available.** A failed load shows Retry and Restore. [Check for missing buy buttons](docs/v0.1/PAYWALL.md) by app build and OS version, run the local simulator tests and roll out updates in phases.

**Use one Swift package.** Sell subscriptions, lifetime upgrades and consumables. Restore purchases and retry interrupted transactions. The Swift SDK has no external dependencies.

**Keep customer records in your project.** A single HTTPS function checks purchases with Apple and handles App Store Server Notifications V2. Firestore stores transaction history and entitlements.

**Check access from the terminal.** Inspect a customer or reconcile a purchase through audited admin calls. Use App Store Connect for financial reports. No extra website to host.

[Customize the paywall](docs/v0.1/SDK.md#native-paywall) · [Read the payment walkthrough](docs/v0.1/PAYMENTS.md)

<br clear="right">

## Try it locally

Watch a purchase unlock Pro, see a retry leave one transaction, then reverse the purchase. No Apple account, signing key or Firebase project needed.

Install [Node 24.12+ on the 24 LTS line, Firebase CLI 16, JDK 25 and OpenSSL 3](docs/v0.1/SETUP.md#local-verification). Then run the demo.

```sh
git clone https://github.com/zschwendi/RevenueDawg.git
cd RevenueDawg
./rd prepare
./rd demo
```

![Local terminal demo with synthetic signed transactions](assets/demo.gif)

The demo uses a short-lived test issuer, Apple’s verification library and local emulators. The deployed verifier accepts only Apple’s pinned root. [Reproduce the tests](docs/v0.1/VERIFY.md).

## Connect your app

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

## When to self-host

Use RevenueDawg when you want to own the paywall code and transaction history, and operating a backend costs you less than your current plan. If you need a visual paywall editor, hosted experiments, managed analytics or turnkey support across stores, include the cost of replacing those tools in your decision.

| Approach | What you run | How you pay |
| --- | --- | --- |
| **RevenueDawg** | SwiftUI paywalls and your own Firebase backend | $0 to RevenueDawg. You cover infrastructure and maintenance. |
| [RevenueCat](https://www.revenuecat.com/pricing/) | A client integrated with a managed purchase service | Free tier and plans based on tracked revenue. |
| [Superwall](https://superwall.com/pricing) | An app integrated with hosted paywall tooling | Free subscription infrastructure. Paywall pricing depends on attributed revenue. |
| [StoreKit 2 directly](https://developer.apple.com/storekit/) | Your own purchase, verification and entitlement logic | Apple terms and any infrastructure you choose. |

## How it fits together

```mermaid
flowchart LR
  S[Swift app] -->|Firebase ID + signed purchase| F[HTTPS function]
  A[App Store] -->|V2 notification| F
  F -->|Verify and fetch current status| A
  F -->|Atomic updates| D[(Firestore)]
  C[Operator CLI] -->|Audited requests| F
```

[Migration](docs/v0.1/MIGRATION.md) · [Build your own dashboard](docs/v0.1/CUSTOM.md) · [Roadmap](ROADMAP.md) · [Contributing](CONTRIBUTING.md) · [License](LICENSE)
