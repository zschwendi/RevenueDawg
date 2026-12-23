# Swift SDK 0.1

Add `https://github.com/zschwendi/RevenueDawg.git` with File → Add Package Dependencies in Xcode. Select a reviewed commit and link the RevenueDawg library. In a local workspace you can also use `.package(path: "../RevenueDawg")`. Enable In-App Purchase on the correct app target. Minimum versions are iOS and iPadOS 16, macOS 13, tvOS 16, watchOS 9 and visionOS 1.

The package has no third-party dependencies. Your app supplies Firebase Auth credentials for the deployment project, using your chosen authentication integration. One instance belongs to exactly one UID. Here is an adapter for apps already using FirebaseAuth.

```swift
import FirebaseAuth
import RevenueDawg
import StoreKit

@MainActor
func connect(endpoint: URL) async throws -> RevenueDawg {
    guard let uid = Auth.auth().currentUser?.uid else { throw DawgError.identityChanged }
    let client = try RevenueDawg(endpoint: endpoint, environment: .sandbox, uid: uid) {
        guard let user = Auth.auth().currentUser, user.uid == uid else {
            throw DawgError.identityChanged
        }
        return (uid, try await user.getIDToken())
    }
    _ = try await client.customer()
    return client
}
```

Use anonymous sign-in or an ordinary sign-in before connecting. Link a guest with Firebase's `link(with:)` on the **same** user, then confirm the UID did not change. If a credential already belongs to another account, stop and resolve the collision through a verified account recovery process. Do not silently merge users. Do not reuse deleted Firebase UIDs or enable automatic cleanup for purchasing anonymous accounts without a recovery design.

## Purchase flow

Start one listener as soon as the session is ready. Keep its task for the full session, independent of the store screen. Update UI on the main actor. The following skeleton uses app-defined error and presentation callbacks.

```swift
let listener = client.listen { result in
    await render(result)
}
let unresolved = await client.retryUnfinished()
let products = try await client.products(offering: "default")
let snapshot = try await client.refresh()
let unlocked = snapshot.allows("pro")
```

Show each product's localized displayName, displayPrice, billing period and terms. Handle missing products and pending approval. On a user tap use `try await client.purchase(product)`. In visionOS use the SwiftUI environment purchase action inside the scene.

```swift
@Environment(\.purchase) private var present
// Inside the purchase button's async task
let result = try await client.purchase(product) { token in
    try await present(product, options: [.appAccountToken(token)])
}
```

A purchased outcome carries a **server** snapshot. Pending and cancelled outcomes grant nothing. The listener processes delayed approvals. Unverified results or HTTP failures stay unfinished. Call `retryUnfinished()` again after connectivity returns. A user-initiated `try await client.restore()` runs AppStore.sync, retries unfinished deliveries and submits current entitlements. Inspect `unresolved` for unmatched purchases. Spent consumables cannot be reconstructed from StoreKit current entitlements.

Use `try await client.spend("credits", amount: 1, key: savedUUID)` online only. Persist one UUID per logical spend before sending. Enforce downstream fulfillment once per receipt key on a trusted server. Never deliver a protected resource solely because a device shows a balance.

## Cache and identity boundary

Refresh at launch, foreground, after purchases and before sensitive operations. The RAM-only cache is scoped to a single instance. Certain connection failures allow up to six hours of UI access from the server timestamp, bounded by each entitlement's expiry. Offline snapshots omit balances and subscription details. The cache is empty after relaunch. `refresh(allowOffline: false)` requires a server response. The device clock and local state are untrusted. Gate protected backend operations against server data and schedule UI refresh at expiry. On sign-out cancel the listener, call `await client.signOut()`, and clear the previous user's views before switching accounts.

## Examples

Run `swift run --package-path Examples Store` on macOS to launch a small sandbox-only SwiftUI paywall. Supply a trusted sandbox endpoint, matching Firebase UID and fresh ID token. Its credential is held only in memory and it has no refresh flow. A real purchase requires a properly signed application with matching bundle, products and sandbox configuration. Copy the example into an appropriately configured Xcode app target for device testing. Supply the period, legal and disclosure copy required for your products before distribution.

For a read-only display of entitlements and balances, set RD_URL and RD_UID and pipe an ID token to `swift run --package-path Examples Inspect`. This registers the customer if missing. Do not use real credentials in CI.

## Native paywall

[Paywall.swift](../../Examples/Store/Paywall.swift) and [PaywallEvents.swift](../../Examples/Store/PaywallEvents.swift) are optional. Copy both into your SwiftUI app or adapt the [sandbox store](../../Examples/Store/Store.swift). No web view, remote UI service or new dependency is involved.

1. Pick an offering with one entitlement, such as the example monthly and lifetime Pro choices. Use the same entitlement in the active-access check. Add an annual subscription to the catalog and list it first in the offering to show it first. Product IDs must match App Store Connect.
2. Provide your own headline, accurate benefits, app terms and privacy links. The sandbox example omits the legal URLs. Set both URLs before shipping. Edit the icon and colors in SwiftUI. The example never advertises a trial or discounts without eligibility checks.
3. Load plans with `client.products(offering:)`. Show localized StoreKit prices and full billing periods. Products outside auto-renewable subscriptions and one-time non-consumables are excluded. Clear stale selections when changing offerings.
4. Keep one transaction listener in your signed-in app session. Purchase the selected product through the SDK and use the verified snapshot to show confirmation. Do not grant access for a pending or cancelled purchase. Keep restore available and surface unresolved items. The server still authorizes protected actions.

Run `swift test --package-path Examples` on macOS to check plan selection. Test with real Sandbox products, including a missing product, a cancelled purchase and a fresh-device restore, before shipping. A code change to this layout requires an app update. The default event sink logs locally. [Handle failed loads, connect your own analytics and check render rates](PAYWALL.md).
