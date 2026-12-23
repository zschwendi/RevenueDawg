import StoreKit
import SwiftUI

// Only the temporary simulator project includes this fixture. No store or network calls.
@main struct PaywallCheck: App {
  @State private var attempts = 0
  @State private var events: [PaywallEvent.Kind] = []
  private let flags = ProcessInfo.processInfo.arguments

  var body: some Scene {
    WindowGroup {
      VStack {
        Paywall(
          title: "Unlock Pro",
          benefits: ["Full access to Pro features", "Restore on your other devices"],
          loadPlans: {
            attempts += 1
            if attempts == 1 {
              if flags.contains("--empty") { return [] }
              if flags.contains("--error") { throw StoreKitError.notAvailableInStorefront }
              if flags.contains("--hang") { try await Task.sleep(for: .seconds(60)) }
            }
            return [
              PaywallPlan(id: "monthly", title: "Monthly", detail: "", price: "$4.99 / month", recurring: true),
              PaywallPlan(id: "forever", title: "Lifetime", detail: "", price: "$79.99 once", recurring: false),
            ]
          },
          report: { events.append($0.kind) },
          loadTimeout: .seconds(2),
          active: flags.contains("--active"), busy: false, status: "",
          purchase: { _ in }, restore: {})
        Text(events.map(\.rawValue).joined(separator: ","))
          .font(.caption2).lineLimit(2).accessibilityIdentifier("events")
      }
    }
  }
}
