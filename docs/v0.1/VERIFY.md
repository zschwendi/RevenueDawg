# Verification and release gates

## Reproduce the local checks

Use the [prerequisites](SETUP.md). Run from a clean checkout. The first five commands require no real Apple key or billing account.

```sh
./rd doctor catalog.example.json
./rd prepare
./rd test
./rd smoke
./rd demo
swift test
swift test --package-path Examples
node --test cli/*.test.mjs
./rd paywall-validate paywall.example.json catalog.example.json
swift build --package-path Examples
cli/build-apple.sh
gitleaks git --redact
```

- Unit tests exercise catalog validation, identity fields, entitlement expiry, grace, revocation and ordering. A test-only ephemeral issuer signs synthetic JWS documents. The deployment trust configuration rejects those test signatures.
- The integration suite runs the HTTP handler against emulated Firebase Authentication and Firestore. It checks owner conflicts, guest linking, direct rules denial, concurrent credits and spending, subscription transitions, notification retries, pagination, audit and role changes. Apple API responses come from a synthetic fixture.
- Smoke loads the exported HTTPS function through the Firebase Functions emulator. It tests registration, access and error paths with dummy credentials. The demo exercises CLI reads through the local adapter. Its GIF replays captured synthetic output with condensed timing.
- Swift tests cover identity, URL validation, cache expiry, server denial, cold starts with injected StoreKit evidence and paywall validation. The build script links the SDK for macOS, iOS including iPadOS, visionOS, tvOS and watchOS and type-checks the SwiftUI store against iOS and visionOS. The two example executables build on macOS.
- GitHub Actions is manual only. Pushes, pull requests and tags do not start CI. Use the Actions tab to launch a check when needed. To draft release notes, explicitly run `gh workflow run release.yml --ref vX.Y.Z` for an existing reviewed tag containing the manual workflow. The release job runs checks first and leaves publication to the maintainer.

## Before releasing a paywall change

Run the [simulator checks and phased rollout checklist](PAYWALL.md) across your supported runtimes. Verify that failed loads can recover and alerts group by app version, build and OS. Test a [remote variant](REMOTE-PAYWALL.md), an empty assignment and a stale edit. Confirm an unknown layout or an older backend keeps the bundled design.

For [offline access](SDK.md#offline-cold-starts), verify an actual sandbox purchase online, terminate the app, disconnect and reopen as the same Firebase user. Check expiry, airplane mode, sign-out and a different UID. Verify that restoring connectivity replaces local access, including after a refund. The simulator checks inject purchases. They cannot establish live Apple behavior.

## Live acceptance still required

1. Deploy a dedicated Sandbox project from a clean clone. Check IAM and billing, secret access, rules, expected app identity and a signed Apple TEST callback. Time the complete workflow before advertising installation times.
2. Use real sandbox testers on each supported platform. Exercise success, cancellation, pending approval, interrupted delivery, reinstall, restore and account switching. Confirm unfinished transactions retry after server failure.
3. Validate a renewal, upgrade, cancellation at term, retry with and without grace, expiry, refund, reversal, and duplicate notification against Apple's records. Confirm a disabled operator loses access. Simulate an outage and recover from a missed notification.
4. Verify backups in isolation, rollback and incident procedures. Obtain independent review of security and dependency risks. Monitor cost and scale under realistic load. Confirm legacy access parity before cutting over.

No build or synthetic test proves those live outcomes. No cloud installation time or production reliability claim is made.
