import Foundation
import Testing

@testable import RevenueDawg

private let catalog = Catalog(
  products: [
    .init(id: "forever", type: "nonConsumable", entitlement: "pro", units: nil),
    .init(id: "coins", type: "consumable", entitlement: "coins", units: 10),
  ],
  offerings: [.init(id: "launch", products: ["forever"]), .init(id: "extras", products: ["coins"])])

@Test func validateRemotePresentationBeforeReplacingLocalCopy() throws {
  let json = #"""
    {"placement":"home","revision":14,"variant":{"id":"b","title":"Choose Pro",
    "benefits":["All features"],"layout":"compact","offering":"launch"}}
    """#
  func decode(_ text: String) throws -> PaywallConfiguration {
    try JSONDecoder().decode(PaywallConfiguration.self, from: Data(text.utf8))
  }
  let value = try decode(json)
  #expect(value.accepts(placement: "home", entitlement: "pro", catalog: catalog))
  #expect(value.variant?.layout == .compact)
  #expect(!value.accepts(placement: "home", entitlement: "other", catalog: catalog))
  #expect(!value.accepts(placement: "elsewhere", entitlement: "pro", catalog: catalog))
  for (find, replacement) in [
    ("launch", "absent"), ("Choose Pro", " "), ("All features", ""), ("14", "0"),
  ] {
    let invalid = try decode(json.replacingOccurrences(of: find, with: replacement))
    #expect(!invalid.accepts(placement: "home", entitlement: "pro", catalog: catalog))
  }
  #expect(throws: DecodingError.self) {
    try decode(json.replacingOccurrences(of: "compact", with: "web"))
  }
  #expect(catalog.paywallProducts("extras", entitlement: "coins") == nil)
  let disabled = try decode(#"{"placement":"home","revision":15,"variant":null}"#)
  #expect(!disabled.accepts(placement: "home", entitlement: "pro", catalog: catalog))
}
