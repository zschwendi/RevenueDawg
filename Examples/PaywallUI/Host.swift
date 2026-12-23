import StoreKit
import SwiftUI

@testable import RevenueDawg

// Only the temporary simulator project includes this fixture. No store or network calls.
@main struct PaywallCheck: App {
  @State private var attempts = 0
  @State private var events: [PaywallEvent] = []
  @State private var configuration: PaywallConfiguration?
  private func record(_ event: PaywallEvent) {
    events.append(event.attributed(to: configuration))
  }
  private let flags = ProcessInfo.processInfo.arguments

  @State private var offlineStatus = "Checking"

  // Persist synthetic server data on this test simulator, then relaunch with an injected purchase.
  private func offlineCheck() async {
    let endpoint = URL(string: "https://fixture.invalid")!
    let uid = "fixture"
    let storage = DeviceStorage(endpoint: endpoint, environment: .sandbox, uid: uid)
    if flags.contains("--save-hint") {
      let record = OfflineRecord(
        token: UUID(), customer: customerHash(uid), environment: .sandbox,
        asOf: Int64(Date().timeIntervalSince1970 * 1000),
        grants: [Entitlement(id: "pro", until: nil, product: "forever", state: "active")])
      storage.write(record)
      offlineStatus = storage.read()?.token == record.token ? "Saved" : "Save failed"
    } else if let record = storage.read() {
      let purchase = LocalPurchase(
        product: "forever", token: record.token, environment: .sandbox,
        subscription: false, expires: nil)
      let offline = OfflineAccess(userID: { uid }, storage: storage, purchases: { [purchase] })
      guard
        let sdk = try? RevenueDawg(
          endpoint: endpoint, environment: .sandbox, uid: uid,
          offline: offline, credentials: { throw URLError(.notConnectedToInternet) })
      else { return }
      let allowed = (try? await sdk.refresh())?.allows("pro") == true
      await sdk.signOut()
      offlineStatus = allowed && storage.read() == nil ? "Recovered and cleared" : "Recovery failed"
    }
  }

  var body: some Scene {
    WindowGroup {
      if flags.contains("--save-hint") || flags.contains("--recover-hint") {
        Text(offlineStatus).task { await offlineCheck() }
      } else {
        checkout
      }
    }
  }

  private var checkout: some View {
    VStack {
      Paywall(
        title: "Unlock Pro",
        benefits: ["Full access to Pro features", "Restore on your other devices"],
        loadPlans: {
          attempts += 1
          if flags.contains("--variant") {
            let json = #"""
              {"placement":"default","revision":3,"variant":{"id":"short","title":"Pro everywhere",
               "benefits":["All Pro features"],"layout":"compact","offering":"default"}}
              """#
            configuration = try JSONDecoder().decode(
              PaywallConfiguration.self, from: Data(json.utf8))
          }
          if attempts == 1 {
            if flags.contains("--empty") { return [] }
            if flags.contains("--error") { throw StoreKitError.notAvailableInStorefront }
            if flags.contains("--hang") { try await Task.sleep(for: .seconds(60)) }
          }
          return [
            PaywallPlan(
              id: "monthly", title: "Monthly", detail: "", price: "$4.99 / month", recurring: true),
            PaywallPlan(
              id: "forever", title: "Lifetime", detail: "", price: "$79.99 once", recurring: false),
          ]
        },
        report: record,
        loadTimeout: .seconds(2),
        configuration: configuration,
        active: flags.contains("--active"), busy: false, status: "",
        purchase: { _ in record(PaywallEvent(.purchased)) }, restore: {})
      Text(events.map(\.kind.rawValue).joined(separator: ","))
        .font(.caption2).lineLimit(2).accessibilityIdentifier("events")
      if configuration != nil {
        Text(events.compactMap { $0.fields["variant_id"] }.joined(separator: ","))
          .accessibilityIdentifier("variants")
      }
    }
  }
}
