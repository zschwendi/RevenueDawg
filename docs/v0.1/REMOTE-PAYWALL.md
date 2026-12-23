# Change a native paywall with JSON

Ship the [SwiftUI example](../../Examples/Store/Store.swift) or adapt the SDK call below. Once that app and the updated [backend](SETUP.md) are installed, you can change the headline, benefits, offering and layout on the next load. The existing Cloud Function serves a Firestore document. There is no dashboard, direct Firestore access, Remote Config SDK or other hosting requirement.

## Try the two variants

From the repo root, validate the [sample](../../paywall.example.json) offline.

```sh
./rd paywall-validate paywall.example.json catalog.example.json
```

For an actual deployment, use your own catalog with a `default` offering for the `pro` entitlement, or adapt both files and the app to your names. Each placement names one screen. Use up to eight variants. Each variant has a unique ID, a positive integer weight, one headline (up to 80 UTF-16 units), one to six distinct benefits (up to 160 units each), a named offering and a layout. Weights total 100. Placement and variant IDs start with a letter and use letters, numbers, dots, underscores or hyphens, up to 100 ASCII characters.

- `standard` shows the large title and icon. `compact` uses a smaller title, tighter spacing and no decorative icon at checkout. Both keep prices, purchase controls, restore and the app's legal links.
- The offering selects an ordered set of existing catalog products. All plans in all variants must unlock the same entitlement. Consumables, arbitrary URLs, executable code, prices and trial fields are rejected. Configure [introductory offers and eligibility](https://developer.apple.com/help/app-store-connect/manage-subscriptions/set-up-introductory-offers-for-auto-renewable-subscriptions/) with Apple. Do not promise an offer in free text. Use StoreKit for actual terms.
- Each placement maps the authenticated customer hash to a stable bucket. Changing copy preserves assignment when variant order and weights stay the same. Reordering or reweighting can move customers. Each request reads one configuration document. Consider read volume when deciding when to refresh.

## Publish or revert

Use a dedicated Sandbox project first. Deploy the updated function using [the setup guide](SETUP.md), set `RD_URL` to the trusted base URL and supply a fresh ID token using your own `token_source` helper. Operator writes require `rdAdmin`. Keep these credentials out of app builds and source control.

```sh
token_source | ./rd paywall-get default
cp paywall.example.json paywall.local.json
# Edit the copy and use the revision returned above. A new placement starts at 0.
./rd paywall-validate paywall.local.json catalog.local.json
token_source | ./rd paywall-set paywall.local.json
token_source | ./rd paywall default
```

`paywall-get` returns the whole config for a reader or admin. `paywall-set` atomically replaces it and increments the revision. A 409 means a competing edit won. Fetch again and review the changes before retrying. `paywall` shows only the calling account's assigned variant. To revert to local UI, publish a file containing the current revision and an empty list, for example `{"placement":"default","revision":1,"variants":[]}`. Save previous JSON yourself to restore older copy. Admin reads and writes are audited. No secrets or personal data belong in copy.

## Integrate

```swift
let offer = try await client.paywall(placement: "default", entitlement: "pro",
                                     fallbackOffering: "default")
let plans = offer.products.compactMap(PaywallPlan.init)
// Pass offer.configuration and these plans to the native view.
```

The [example](../../Examples/Store/Store.swift) uses `offer.configuration` for this presentation only. The app chooses the expected entitlement. An absent document, disabled placement, incompatible layout, invalid mapping or unavailable config endpoint keeps the built-in design and default offering. The config request uses a two-second network timeout. If an assigned offering yields no usable products, the SDK tries the fallback offering when different. Missing or unavailable catalog data, auth errors and StoreKit failures go through the regular [Retry and Restore flow](PAYWALL.md). The example still needs connectivity for checkout. Use `client.products(offering:)` alone to skip remote config entirely.

For a custom UI, `client.paywallConfiguration(placement:)` exposes the raw decoded assignment. Check your entitlement and catalog before using it. Never let remote data grant access. Ship new layout implementations, legal link changes and new client capabilities in an app update.

## Measure outcomes

For remote presentations, the example tags `paywall_rendered` and `paywall_purchased` with `placement`, `variant_id` and `paywall_revision`. The first event counts a laid-out buy button. The second counts an immediate purchase that returned an active server entitlement. A pending approval, cancellation, restore or failed verification does not count as an immediate purchase. The initial request precedes assignment. Built-in presentations omit variant fields.

Use the [event sink](PAYWALL.md) to compare purchases per render within one placement, revision and time window. This is a per-impression indicator. Repeat views and delayed approvals affect it. No analytics service is connected by default.
