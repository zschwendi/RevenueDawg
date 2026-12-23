# Roadmap

## Available for evaluation

Swift SDK with [optional offline cold starts](docs/v0.1/SDK.md#offline-cold-starts), native store example with [remote paywall variants](docs/v0.1/REMOTE-PAYWALL.md), StoreKit verification and V2 processing, Firestore projections, consumable wallets, role-gated HTTP queries, operator CLI, emulator demo and manual CI.

## Before a stable release

- Validate a fresh billed deployment and a real purchase, renewal, grace, refund, restore and account transition in Apple Sandbox on supported devices.
- Exercise dropped notifications, long outages, clock skew, replay, load and backup restoration. Design explicit reconciliation and health alerts.
- Review rate limiting, IAM, incident response, upstream dependencies, data retention and privacy with an independent reviewer.
- Document reliable handling of unbound purchases and legacy migrations before expanding eligibility.

## Candidate extensions

Additional storage adapters, payment providers and operator tooling can follow real deployment feedback. The core remains headless and Apple-first. No hosted dashboard or financial analytics pipeline is planned.
