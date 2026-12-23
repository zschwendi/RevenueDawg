# RevenueDawg for Google Play

**Experimental. Google Play license testers only.** This branch adds a Kotlin library and an optional verifier to the same HTTPS function the Swift SDK uses. Pair one Play package with one Apple bundle in a **dedicated Sandbox project**. Keep the Apple configuration. The server refuses Play configuration in Production and rejects purchases missing Google's test marker.

A user signs in on both devices with the **same Firebase Auth UID**. Both clients then see the same `pro` entitlement from `POST /v1/entitlements`. An Apple lifetime unlock survives a Play subscription expiring. Independent anonymous sign-ins create different accounts. Link guest accounts before switching devices. Never merge accounts by email or attach someone else's receipt.

## Run the tests without cloud accounts

From the repository root, use the [backend prerequisites](../docs/v0.1/SETUP.md#local-verification) with JDK 25. The integration suite uses real Auth and Firestore emulators with simulated Publisher responses. The smoke test starts the actual function and checks both registration routes. Neither suite calls Google Play.

```sh
./rd prepare
./rd test
./rd smoke
```

For Android, use JDK 21, Gradle 9.8.2, Android SDK Platform 37 and Build Tools 36.0.0. Set `ANDROID_HOME` to the SDK. The library targets API 26+ and uses Google Play Billing 9.2.1.

```sh
gradle -p android assembleDebug assembleRelease testDebugUnitTest lintDebug
```

## Connect the Sandbox project

1. Follow [Firebase setup](../docs/v0.1/FIREBASE.md) for a new project and review the [Apple configuration](../docs/v0.1/SETUP.md). Register the Android app under its exact package name in that project. Configure the same login provider in both apps. Keep Android Firebase configuration inside your app. The library takes a fresh ID token from your sign-in code.
2. In Play Console set up a test app, an auto-renewing subscription and one ordinary base plan. Add [license testers](https://developer.android.com/google/play/billing/test) and use a **test payment method**. A test track alone can charge real money. Never point real buyers at this branch. Rejecting an ineligible purchase on the backend cannot prevent a charge in the Play sheet.
3. Enable the Google Play Android Developer API and IAM Service Account Credentials API. Create a dedicated Play verifier service account in the same GCP project. Follow [Google's permissions guide](https://developers.google.com/android-publisher/getting_started) to grant that account financial-data access and order/subscription management scoped to the test app. Avoid project-wide owner or editor access.
4. Identify the actual runtime service account of the Firebase function. On the verifier service account alone, authorize that runtime to mint short-lived access tokens via [iam.serviceAccounts.getAccessToken](https://cloud.google.com/iam/docs/service-account-permissions). Prefer a minimal custom role. The standard Service Account Token Creator role grants additional powers. The verifier uses runtime credentials and short-lived impersonation for the Android Publisher scope. Keep service account keys out of the app and repository.
5. Copy [play.example.json](../play.example.json) to `play.local.json`. Set your package, verifier email and plan mappings. Each pair of Play product ID and base plan ID maps to a subscription ID in your existing catalog. In the example, Play `pro` with base plan `monthly` maps to `example.pro.monthly`, which grants `pro` on both devices. Retain all historical mappings.
6. Only after reviewing deployment and billing, run `./rd setup play.local.json` with **Sandbox** and your dedicated project ID. This replaces the project's Firestore rules with deny-all, updates the existing settings secret and deploys one function. Keep the operator and store credentials outside Git. Plain `./rd setup` writes Apple-only settings. `./rd upgrade` retains existing settings.

## Use the library

Include the pinned checkout as a local module in an Android project using a compatible Android Gradle Plugin. Configure Google and Maven Central repositories. The module uses built-in Kotlin. No web UI, additional host, Firebase client SDK or API key is required by the library.

```kotlin
// settings.gradle.kts
include(":revenuedawg")
project(":revenuedawg").projectDir = file("vendor/RevenueDawg/android")

// app/build.gradle.kts, inside dependencies
implementation(project(":revenuedawg"))
```

Keep one instance per login. The following example uses Firebase Auth and Google Tasks already in a host app. `register`, `access` and `verify` are **blocking**. Run them on a worker thread. Discard callbacks and all cached UI on sign-out, including when another account replaces the original one.

```kotlin
import com.google.android.gms.tasks.Tasks
import com.google.firebase.auth.FirebaseAuth
import dev.revenuedawg.RevenueDawg

val auth = FirebaseAuth.getInstance()
val uid = requireNotNull(auth.currentUser).uid
val dawg = RevenueDawg(functionUrl, uid, applicationContext.packageName) {
    val user = requireNotNull(auth.currentUser)
    check(user.uid == uid)
    requireNotNull(Tasks.await(user.getIdToken(false)).token)
}

worker.execute {
    val plans = dawg.register()
    val access = dawg.access()
    // Present plans only if the session is still current and access.has("pro") is false.
}
```

Use the host app's single connected [BillingClient](https://developer.android.com/google/play/billing/integrate). The app owns the activity, connection lifecycle, price display, error handling and purchase listener.

- Call `dawg.query(billing, plan)` with a callback. Check the billing result and choose the matching product from `result.productDetailsList`. Display the current localized price, billing period, renewal and cancellation terms from `dawg.offer(plan, product).pricingPhases`. Never reuse stale product details.
- On explicit user confirmation call `dawg.launch(activity, billing, plan, product)` on the main thread. This supplies the server-issued obfuscated account ID. An OK launch result means the sheet opened. Wait for the purchase listener.
- On connection, foreground and user restore, run `dawg.restore(billing)`. Pass successful results and purchases from the listener to the same worker code. Check the active account again before updating the UI. Refresh shared access even if the Play list is empty.

```kotlin
// Call on the worker after a successful billing result. Surface exceptions to the host.
fun syncPurchases(dawg: RevenueDawg, purchases: List<com.android.billingclient.api.Purchase>): Boolean {
    for (purchase in purchases) {
        if (purchase.purchaseState == com.android.billingclient.api.Purchase.PurchaseState.PURCHASED) {
            dawg.verify(purchase)
        }
    }
    return dawg.access().has("pro")
}
```

Keep pending payments locked. Never grant locally based on a billing callback or acknowledge on-device. Retry transient errors and unfinished deliveries promptly with backoff. Manage cancellations through the originating store. Verify the current server entitlement again for protected server resources.

## Verification and limits

[Authenticated API](../docs/v0.1/API.md#google-play-sandbox) · [Firestore fields](../docs/v0.1/SCHEMA.md#google-play-sandbox) · [Play security guidance](https://developer.android.com/google/play/billing/security) · [Subscription lifecycle](https://developer.android.com/google/play/billing/lifecycle/subscriptions)

The server checks [subscriptionsv2](https://developers.google.com/android-publisher/api-ref/rest/v3/purchases.subscriptionsv2) under the configured package and compares the obfuscated account to the registered user. It commits the owner, purchase and grant in a Firestore transaction before acknowledging eligible purchases. One Play token has one current projection, even after renewal or retry. A cancellation retains access through paid expiry. Grace ends at Google's current expiry. Hold, pause and expiration give no access from that purchase.

This first pass supports a single auto-renewing base plan per purchase. It excludes add-ons, offers, linked or replacement purchases, prepaid plans, installment plans, consumables and one-time Play purchases. It does not include an Android paywall editor or Play real-time developer notifications. The backend stores no raw Play token and cannot proactively refresh. Early revocation or renewal can be stale until the app resubmits the token. Ordinary expiry is still enforced on every read. The Apple reconciliation CLI accepts only Apple transaction IDs.

Before wider use, test with a real license tester and a physical device. Check matching UID access in Swift, conflicting UID rejection, acknowledgement retry, cancellation, renewal, hold and refunds. Add secure notification ingestion, reconciliation, rate limits and operational review before production. There is no production switch in this branch.
