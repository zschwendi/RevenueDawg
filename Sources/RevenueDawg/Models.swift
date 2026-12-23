import CryptoKit
import Foundation

public enum StoreEnvironment: String, Codable, Sendable {
  case sandbox = "Sandbox"
  case production = "Production"
}

public struct Catalog: Codable, Sendable {
  public struct Item: Codable, Sendable, Identifiable {
    public let id: String
    public let type: String
    public let entitlement: String
    public let units: Int?
  }
  public struct Offering: Codable, Sendable, Identifiable {
    public let id: String
    public let products: [String]
  }
  public let products: [Item]
  public let offerings: [Offering]
}

public struct Customer: Codable, Sendable {
  public let customer: String
  public let environment: StoreEnvironment
  public let appAccountToken: UUID
  public let catalog: Catalog
}

public struct Entitlement: Codable, Sendable, Identifiable {
  public let id: String
  public let until: Int64?
  public let product: String
  public let state: String
}

public struct Subscription: Codable, Sendable, Identifiable {
  public let id: String
  public let original: String
  public let product: String
  public let state: String
  public let expiresAt: Int64
  public let graceUntil: Int64?
  public let autoRenew: Int?
  public let billingRetry: Bool
}

public struct Balance: Codable, Sendable, Identifiable {
  public let id: String
  public let balance: Int
}

public struct SpendReceipt: Codable, Sendable {
  public let entitlement: String
  public let amount: Int
  public let key: UUID
  public let balance: Int
  public let spentAt: Int64
}

public struct Snapshot: Codable, Sendable {
  public let customer: String
  public let environment: StoreEnvironment
  public let asOf: Int64
  public let entitlements: [Entitlement]
  public let subscriptions: [Subscription]
  public let balances: [Balance]

  /// True for local presentation hints. Never sent to or decoded from the API.
  public internal(set) var isOffline = false
  private enum CodingKeys: CodingKey {
    case customer, environment, asOf, entitlements, subscriptions, balances
  }
  static let maxAge: Int64 = 21_600_000

  /// A presentation hint only. Authorize protected operations on your server.
  public func allows(_ entitlement: String, at date: Date = Date()) -> Bool {
    let now = Int64(date.timeIntervalSince1970 * 1000)
    guard now >= asOf - 60000, now - asOf < Self.maxAge else { return false }
    return entitlements.contains {
      $0.id == entitlement && ($0.until ?? .max) > max(now, asOf)
    }
  }

  func offline(at date: Date) -> Snapshot? {
    let ms = Int64(date.timeIntervalSince1970 * 1000)
    guard ms >= asOf, ms - asOf < Self.maxAge else { return nil }
    return Snapshot(
      customer: customer, environment: environment, asOf: asOf,
      entitlements: entitlements.filter { ($0.until ?? .max) > ms },
      subscriptions: [], balances: [], isOffline: true)
  }
}

public enum DawgError: Error, Sendable {
  case invalidEndpoint, identityChanged, invalidResponse, unknownProduct, unverified,
    unsupportedResult
  case server(Int, String)
}

func customerHash(_ uid: String) -> String {
  SHA256.hash(data: Data(uid.utf8)).map { String(format: "%02x", $0) }.joined()
}
