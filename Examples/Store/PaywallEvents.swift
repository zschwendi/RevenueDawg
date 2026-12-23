import Foundation
import OSLog
import StoreKit
import RevenueDawg

/// Forward these bounded fields to the app's existing event sink if desired.
/// No account data, receipt, arbitrary error descriptions, URLs or userInfo.
struct PaywallEvent: Equatable, Sendable {
  enum Kind: String {
    case requested = "paywall_requested"
    case rendered = "paywall_rendered"
    case alreadyActive = "paywall_already_active"
    case loadFailed = "paywall_load_failed"
    case retry = "paywall_retry"
    case purchased = "paywall_purchased"
    case purchaseFailed = "paywall_purchase_failed"
    case restoreFailed = "paywall_restore_failed"
  }

  let kind: Kind
  private(set) var fields: [String: String]
  typealias Sink = @MainActor (PaywallEvent) -> Void

  init(_ kind: Kind, error: Error? = nil) {
    self.kind = kind
    let os = ProcessInfo.processInfo.operatingSystemVersion
    #if os(visionOS)
      let platform = "visionOS"
    #elseif os(macOS)
      let platform = "macOS"
    #else
      let platform = "iOS"
    #endif
    var values = [
      "app_version": Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "dev",
      "app_build": Bundle.main.infoDictionary?["CFBundleVersion"] as? String ?? "dev",
      "platform": platform,
      "os_version": "\(os.majorVersion).\(os.minorVersion).\(os.patchVersion)",
    ]
    if let error {
      let ns = error as NSError
      if let reason = error as? PlanFailure {
        values["error_domain"] = "paywall"
        values["error_code"] = reason.rawValue
      } else {
        if error is StoreKitError || ns.domain == SKErrorDomain {
          values["error_domain"] = "storekit"
        } else if ns.domain == NSURLErrorDomain {
          values["error_domain"] = "network"
        } else {
          values["error_domain"] = "other"
        }
        values["error_code"] = String(ns.code)
      }
    }
    fields = values
  }

  func attributed(to configuration: PaywallConfiguration?) -> PaywallEvent {
    guard let configuration, let variant = configuration.variant else { return self }
    var copy = self
    copy.fields["placement"] = configuration.placement
    copy.fields["variant_id"] = variant.id
    copy.fields["paywall_revision"] = String(configuration.revision)
    return copy
  }

  private static let logger = Logger(subsystem: "RevenueDawg", category: "Paywall")
  static func log(_ event: PaywallEvent) {
    let metadata = event.fields.sorted { $0.key < $1.key }
      .map { "\($0.key)=\($0.value)" }.joined(separator: " ")
    logger.notice("\(event.kind.rawValue, privacy: .public) \(metadata, privacy: .public)")
  }
}

enum PlanFailure: String, Error {
  case empty = "no_supported_plans"
  case timeout
}

/// A timed-out request may still complete inside StoreKit. Ignore superseded results.
struct PaywallLoad {
  private(set) var plans: [PaywallPlan] = []
  private(set) var attempt = 1
  private(set) var loading = true
  var request: Int? { loading ? attempt : nil }

  mutating func retry() -> Bool {
    guard !loading, plans.isEmpty else { return false }
    attempt += 1
    loading = true
    return true
  }

  mutating func finish(_ result: Result<[PaywallPlan], Error>, for id: Int) -> PaywallEvent? {
    guard request == id else { return nil }
    loading = false
    switch result {
    case .success(let loaded) where !loaded.isEmpty:
      plans = loaded
      return nil
    case .success:
      return PaywallEvent(.loadFailed, error: PlanFailure.empty)
    case .failure(let error):
      return PaywallEvent(.loadFailed, error: error)
    }
  }
}
