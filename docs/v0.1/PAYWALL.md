# Detect a broken paywall before a full rollout

A working purchase API can still have a broken paywall on one OS version. The [SwiftUI example](../../Examples/Store/Paywall.swift) distinguishes opening the screen from laying out a usable plan. Test those paths separately, then watch each build and OS during rollout.

To try another headline, layout or set of plans, see [remote configuration and variant measurement](REMOTE-PAYWALL.md). Local presentation remains the fallback.

## Recover without guessing a price

The example displays a loading indicator while it fetches products and checks access. If loading throws, produces no supported plan or exceeds 20 seconds, it displays an explanation, **Retry** and **Restore purchases**. Retry starts one fresh attempt. A late result from a timed-out attempt cannot replace the new plans. The transaction listener stays alive independently. No fallback invents products or grants access.

Change `loadTimeout` to fit your network budget. Keep your purchase and restore handlers guarded while busy. Preserve your normal session refresh and sign-in recovery for expired tokens. A retry cannot repair an incorrect product ID or store configuration.

## Record the right events

Copy [Paywall.swift](../../Examples/Store/Paywall.swift) and [PaywallEvents.swift](../../Examples/Store/PaywallEvents.swift) together. See [Store.swift](../../Examples/Store/Store.swift) for the integration. By default events go to Apple unified logging under subsystem `RevenueDawg`, category `Paywall`. This is local logging. No events are sent to the project maintainers or automatically uploaded to Firebase.

| Event | Meaning |
| --- | --- |
| `paywall_requested` | The paywall screen appeared, including loading and recovery states. |
| `paywall_rendered` | The checkout button for a supported plan reached nonzero layout. Count once per appearance, including a successful retry. |
| `paywall_already_active` | The customer already has access. Exclude this visit from expected checkouts. |
| `paywall_load_failed` | A load threw, timed out or yielded no supported plans. Count each failed attempt. |
| `paywall_retry` | The user started another attempt on this screen. |
| `paywall_purchased` | An immediate checkout returned a server snapshot with access. |
| `paywall_purchase_failed`, `paywall_restore_failed` | The purchase or restore handler threw. Normal cancellation and pending approval are separate states. |

Every event includes `app_version`, `app_build`, `platform` and `os_version`. Failures include a bounded `error_domain` and `error_code`, including StoreKit codes, `timeout` and `no_supported_plans`. Keep raw errors, user info, IDs, receipts, request URLs and tokens out of analytics.

If the host already uses [Firebase Analytics](https://firebase.google.com/docs/analytics/events?platform=ios), supply a sink when constructing the example store. Apply the app's consent choices before forwarding any event. Other providers can use the same closure.

```swift
// In the host app with FirebaseAnalytics configured.
StoreView(client: client, report: { event in
  PaywallEvent.log(event)
  guard analyticsAllowed else { return }
  Analytics.logEvent(event.kind.rawValue, parameters: event.fields)
})
```

Layout is evidence that a button exists. It cannot prove someone saw it or could tap it. A routing failure that never presents the screen also produces no screen events. Track the upstream upgrade action separately and alert on missing traffic for a normally busy build. For a stronger denominator, move the requested event to that action and remove the example's matching onAppear event. Never emit both for the same visit.

## Alert by version, build and OS

Run `./rd paywall-check` in an existing monitor or from a terminal. It reads a JSON array on standard input and prints a report for each version, build, platform and OS combination. Use one completed time window and one app per run. Supply individual event rows or aggregated counts. Omit `count` for a single event. Include requested, rendered and already-active events, plus optional load failures and retries. Filter out other events. Always include requests for groups with zero renders.

This example deliberately exits **2** because only 12 of 20 eligible visits reached the buy button.

```sh
./rd paywall-check <<'JSON'
[
  {"name":"paywall_requested","app_version":"2.1","app_build":"42","platform":"iOS","os_version":"27.0.0","count":25},
  {"name":"paywall_already_active","app_version":"2.1","app_build":"42","platform":"iOS","os_version":"27.0.0","count":5},
  {"name":"paywall_rendered","app_version":"2.1","app_build":"42","platform":"iOS","os_version":"27.0.0","count":12}
]
JSON
```

- Eligible visits equal requests minus already-active visits. The render rate is rendered visits divided by eligible visits. A retry is part of the original visit.
- The example raises `no_renders` for zero renders after at least five eligible visits, and `low_render_rate` below 90% after at least twenty. Both return exit code 2. Tune these starting thresholds against healthy releases in [the checker](../../cli/paywall-check.mjs).
- `check_data` also returns 2 for inconsistent totals or zero requests in a supplied group. Invalid or empty input returns 1. Healthy and low-volume groups return 0. Treat `collecting` as insufficient data.
- For an alert, connect nonzero exits to your own notification channel and test delivery with the example above. For a low-latency source, check completed 15-minute windows, allow for ingestion delay and investigate repeated drops. Batch analytics exports can lag. Verify freshness before using them for a release decision. Monitor ingestion separately because a completely absent group cannot be inferred from the other rows.

## Exercise the buy button locally

With Xcode, XcodeGen and Python 3 installed, run the following commands at the repo root. These checks require no store credentials or deployment.

```sh
swift test --package-path Examples
node --test cli/paywall-check.test.mjs
cli/test-paywall-ui.sh
```

The [UI tests](../../Examples/PaywallUI/PaywallUITests.swift) compile the actual example paywall into a disposable test app. They use injected display plans and failures. They check a hittable buy button, recovery after an empty result, StoreKit error and timeout, event counts, restore availability, existing access and variant attribution. A separate scenario saves a synthetic grant to the simulator Keychain, relaunches, injects a matching purchase and verifies cleanup on sign-out. The checkout handler never charges anyone.

The script creates and removes its own simulator for each available iOS 16+ runtime. To require specific installed versions, pass them explicitly, for example `cli/test-paywall-ui.sh 27.0 27.1`. Missing requested runtimes fail the check. Run the list you support across compatible Xcode installations. Installed runtimes alone may leave gaps. Adapt the test to your real app's presentation path and check localized prices and a real Sandbox purchase on a device. GitHub Actions does not run this automatically.

## Roll out an app update gradually

1. Before submission, verify a healthy sample and deliberately break the test catalog. Confirm that Retry appears and that the alert reaches someone who can pause the rollout.
2. In App Store Connect, select the app version and enable [phased release for automatic updates](https://developer.apple.com/help/app-store-connect/update-your-app/release-a-version-update-in-phases/). Apple rolls eligible automatic updates out over seven days starting at 1%. Anyone can still manually download the update.
3. Compare the new build with the last healthy one on each OS. Watch both the render rate and load errors. Inspect small groups manually before widening availability.
4. On a sustained drop, pause the phased release, reproduce on the affected runtime and inspect the error code and product configuration. Pausing leaves already updated devices on that build. Fix configuration or submit a corrected build, then verify recovery before resuming.
