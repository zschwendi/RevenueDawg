import Foundation
import Security
import StoreKit

// Only this adapter can turn a verified, directly purchased StoreKit item into a local hint.
// A hint cannot submit, finish, spend, bind an account or grant anything on the server.
struct LocalPurchase: Sendable {
  let product: String
  let token: UUID
  let environment: StoreEnvironment
  let subscription: Bool
  let expires: Date?

  static func current() async -> [Self] {
    var items: [Self] = []
    for await result in Transaction.currentEntitlements {
      guard !Task.isCancelled else { return [] }
      guard case .verified(let t) = result, t.appBundleID == Bundle.main.bundleIdentifier,
        let token = t.appAccountToken, t.ownershipType == .purchased,
        t.revocationDate == nil, !t.isUpgraded,
        t.productType == .nonConsumable || t.productType == .autoRenewable
      else { continue }
      let environment: StoreEnvironment
      switch t.environment {
      case .sandbox: environment = .sandbox
      case .production: environment = .production
      default: continue
      }
      items.append(
        Self(
          product: t.productID, token: token, environment: environment,
          subscription: t.productType == .autoRenewable, expires: t.expirationDate))
    }
    return items
  }
}

// Only retain the grants a server actually confirmed, never a Firebase credential or balance.
struct OfflineRecord: Codable, Sendable {
  let token: UUID
  let customer: String
  let environment: StoreEnvironment
  let asOf: Int64
  let grants: [Entitlement]

  func snapshot(matching purchases: [LocalPurchase], at now: Date) -> Snapshot? {
    let ms = Int64(now.timeIntervalSince1970 * 1000)
    guard asOf > 0, ms >= asOf, ms - asOf < Snapshot.maxAge else { return nil }
    let matched = grants.compactMap { grant -> Entitlement? in
      guard grant.state == "active" || grant.state == "grace",
        (grant.until ?? .max) > ms
      else { return nil }
      for item in purchases
      where item.product == grant.product && item.token == token
        && item.environment == environment
      {
        if !item.subscription {
          if grant.state == "active", grant.until == nil, item.expires == nil { return grant }
          continue
        }
        guard let end = grant.until, let expires = item.expires else { continue }
        // currentEntitlements includes subscriptions in grace after the paid period ends.
        if grant.state == "grace" { return grant }
        let cutoff = min(end, Int64(expires.timeIntervalSince1970 * 1000))
        if cutoff > ms {
          return Entitlement(
            id: grant.id, until: cutoff, product: grant.product, state: grant.state)
        }
      }
      return nil
    }
    guard !matched.isEmpty else { return nil }
    return Snapshot(
      customer: customer, environment: environment, asOf: asOf,
      entitlements: matched, subscriptions: [], balances: [], isOffline: true)
  }
}

protocol OfflineStorage: Sendable {
  func read() -> OfflineRecord?
  func write(_ record: OfflineRecord?)
}

struct DeviceStorage: OfflineStorage {
  let scope: String

  init(endpoint: URL, environment: StoreEnvironment, uid: String) {
    let app = Bundle.main.bundleIdentifier ?? ""
    scope = customerHash(
      [app, endpoint.absoluteString, environment.rawValue, customerHash(uid)]
        .joined(separator: "\n"))
  }

  private var query: [String: Any] {
    [
      kSecClass as String: kSecClassGenericPassword,
      kSecUseDataProtectionKeychain as String: true,
      kSecAttrService as String: "dev.revenuedawg.offline.v1",
      kSecAttrAccount as String: scope,
    ]
  }

  func read() -> OfflineRecord? {
    var lookup = query
    lookup[kSecReturnData as String] = true
    var result: CFTypeRef?
    guard SecItemCopyMatching(lookup as CFDictionary, &result) == errSecSuccess,
      let data = result as? Data
    else { return nil }
    return try? JSONDecoder().decode(OfflineRecord.self, from: data)
  }

  func write(_ record: OfflineRecord?) {
    // Remove the old value first so a failed replacement cannot leave the old grants in place.
    let status = SecItemDelete(query as CFDictionary)
    guard status == errSecSuccess || status == errSecItemNotFound,
      let record, let data = try? JSONEncoder().encode(record)
    else { return }
    var attributes = query
    attributes[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
    attributes[kSecValueData as String] = data
    SecItemAdd(attributes as CFDictionary, nil)
  }
}

struct OfflineAccess: Sendable {
  let userID: @Sendable () -> String?
  let storage: any OfflineStorage
  var purchases: @Sendable () async -> [LocalPurchase] = LocalPurchase.current
}
