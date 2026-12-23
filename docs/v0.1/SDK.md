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

By default, `refresh()` uses only a session-local memory cache on selected connection errors. `refresh(allowOffline: false)` always requires the server. Use `snapshot.isOffline` to distinguish a local result. Refresh at launch, on foreground, after purchases and before sensitive operations. Cancel the listener, call `await client.signOut()` and clear the previous user's views before switching accounts.

### Offline cold starts

Opt in when creating the actor. Supply a live, synchronous lookup of the current Firebase UID, including when token refresh is unavailable. Do not close over a fixed UID for that lookup. Initialize the actor after local Auth state has settled. Unlike the online-only `connect` helper above, check the local hint **before** waiting for registration or a network token.

```swift
guard let uid = Auth.auth().currentUser?.uid else { throw DawgError.identityChanged }
let client = try RevenueDawg(
    endpoint: endpoint, environment: .sandbox, uid: uid,
    offlineUserID: { Auth.auth().currentUser?.uid }
) {
    guard let user = Auth.auth().currentUser, user.uid == uid else {
        throw DawgError.identityChanged
    }
    return (uid, try await user.getIDToken())
}

// At launch, use app-defined rendering functions for this same signed-in session.
if let hint = await client.localEntitlements() {
    renderLocalUI(pro: hint.allows("pro"))
}
// Keep trying the network. A successful response always replaces local UI.
_ = try await client.customer()
let latest = try await client.refresh()
renderLocalUI(pro: latest.allows("pro"))
```

On first use, call `customer()` online and obtain a successful entitlement snapshot. The SDK keeps the app account token, customer hash, environment, confirmed grants and server timestamp in a [device-only Keychain item](https://developer.apple.com/documentation/security/ksecattraccessibleafterfirstunlockthisdeviceonly) scoped by app, endpoint, environment and user. It stores no bearer token, receipt, credit balance or transaction history. A missing or inaccessible record yields no offline hint.

On relaunch, [verified StoreKit current entitlements](https://developer.apple.com/documentation/storekit/transaction/currententitlements) must match the app, environment, account token and a previously authorized product. Only directly purchased non-consumables and auto-renewable subscriptions qualify. Unverified, upgraded and revoked purchases are ignored. Grace is bounded by the last server-confirmed grace deadline. The earlier of subscription expiry and server expiry applies to active plans. All hints end strictly before six hours from the server snapshot, even lifetime hints. Reading a hint never extends it.

The opt-in `refresh()` path also tries this check on offline, connection, DNS and timeout URL errors. An unavailable credential provider may throw its own error before an HTTP request. Use `localEntitlements()` for the immediate startup path and retry the server when connectivity returns. Never use the local hint to override an authentication failure or authoritative removal. Clear the UI on sign-out, identity errors, denial, expiry or an empty response. If registration fails offline, keep only a still-valid hint for the same session. Reevaluate `allows` as time passes and schedule refresh at the earlier cutoff. Never gate protected server operations with a device snapshot.

No online history, no matching Apple purchase or no current user means no offline unlock. A missed revocation may remain invisible while offline. The manual-token sandbox app does not have a persistent Auth session and leaves this feature off. Test your signed app with Apple Sandbox on a device before shipping.

## Examples

Run `swift run --package-path Examples Store` on macOS to launch a small sandbox-only SwiftUI paywall. Supply a trusted sandbox endpoint, matching Firebase UID and fresh ID token. Its credential is held only in memory and it has no refresh flow. A real purchase requires a properly signed application with matching bundle, products and sandbox configuration. Copy the example into an appropriately configured Xcode app target for device testing. Supply the period, legal and disclosure copy required for your products before distribution.

For a read-only display of entitlements and balances, set RD_URL and RD_UID and pipe an ID token to `swift run --package-path Examples Inspect`. This registers the customer if missing. Do not use real credentials in CI.

## Native paywall

[Paywall.swift](../../Examples/Store/Paywall.swift) and [PaywallEvents.swift](../../Examples/Store/PaywallEvents.swift) are optional. Copy both into your SwiftUI app or adapt the [sandbox store](../../Examples/Store/Store.swift). No web view, remote UI service or new dependency is involved.

1. Pick an offering with one entitlement, such as the example monthly and lifetime Pro choices. Use the same entitlement in the active-access check. Add an annual subscription to the catalog and list it first in the offering to show it first. Product IDs must match App Store Connect.
2. Provide your own headline, accurate benefits, app terms and privacy links. The sandbox example omits the legal URLs. Set both URLs before shipping. Edit the icon and colors in SwiftUI. The example never advertises a trial or discounts without eligibility checks.
3. Use [remote paywall configuration](REMOTE-PAYWALL.md) or load plans directly with `client.products(offering:)`. Show localized StoreKit prices and full billing periods. Products outside auto-renewable subscriptions and one-time non-consumables are excluded. Clear stale selections when changing offerings.
4. Keep one transaction listener in your signed-in app session. Purchase the selected product through the SDK and use the verified snapshot to show confirmation. Do not grant access for a pending or cancelled purchase. Keep restore available and surface unresolved items. The server still authorizes protected actions.

Run `swift test --package-path Examples` on macOS to check plan selection. Test with real Sandbox products, including a missing product, a cancelled purchase and a fresh-device restore, before shipping. A code change to this layout requires an app update. The default event sink logs locally. [Handle failed loads, connect your own analytics and check render rates](PAYWALL.md).
