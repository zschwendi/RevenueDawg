import Foundation

/// A presentation choice for a single authenticated customer. Prices and terms come from StoreKit.
public struct PaywallConfiguration: Decodable, Sendable {
  public enum Layout: String, Decodable, Sendable {
    case standard, compact
  }

  public struct Variant: Decodable, Sendable, Identifiable {
    public let id: String
    public let title: String
    public let benefits: [String]
    public let offering: String
    public let layout: Layout
  }

  public let placement: String
  public let revision: Int
  public let variant: Variant?

  func accepts(placement expected: String, entitlement: String, catalog: Catalog) -> Bool {
    func identifier(_ id: String) -> Bool {
      id.range(of: #"^[A-Za-z][A-Za-z0-9_.-]{0,99}\z"#, options: .regularExpression) != nil
    }
    func text(_ value: String, limit: Int) -> Bool {
      !value.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && value.utf16.count <= limit
        && value.rangeOfCharacter(from: .controlCharacters) == nil
    }
    guard placement == expected, identifier(placement), revision > 0, let variant,
      identifier(variant.id), identifier(variant.offering), text(variant.title, limit: 80),
      (1...6).contains(variant.benefits.count),
      Set(variant.benefits).count == variant.benefits.count,
      variant.benefits.allSatisfy({ text($0, limit: 160) })
    else { return false }
    return catalog.paywallProducts(variant.offering, entitlement: entitlement) != nil
  }
}

extension Catalog {
  func paywallProducts(_ offering: String, entitlement: String) -> [String]? {
    guard let ids = offerings.first(where: { $0.id == offering })?.products, !ids.isEmpty,
      ids.allSatisfy({ id in
        products.contains {
          $0.id == id && $0.entitlement == entitlement
            && ($0.type == "subscription" || $0.type == "nonConsumable")
        }
      })
    else { return nil }
    return ids
  }
}
