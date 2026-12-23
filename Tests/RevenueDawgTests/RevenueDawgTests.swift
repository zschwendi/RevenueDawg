import Foundation
import Testing

@testable import RevenueDawg

private let snapshot = Snapshot(
  customer: "abc", environment: .sandbox, asOf: 100000,
  entitlements: [
    Entitlement(id: "pro", until: 101000, product: "month", state: "grace"),
    Entitlement(id: "full", until: nil, product: "lifetime", state: "active"),
  ],
  subscriptions: [], balances: [Balance(id: "coins", balance: 50)])

@Test func deadlineAndCache() {
  #expect(snapshot.allows("pro", at: Date(timeIntervalSince1970: 100)))
  #expect(!snapshot.allows("pro", at: Date(timeIntervalSince1970: 101)))
  #expect(snapshot.offline(at: Date(timeIntervalSince1970: 101))?.balances.isEmpty == true)
  #expect(
    snapshot.offline(at: Date(timeIntervalSince1970: 101))?.entitlements.map(\.id) == ["full"])
  #expect(snapshot.offline(at: Date(timeIntervalSince1970: 99)) == nil)
  #expect(snapshot.offline(at: Date(timeIntervalSince1970: 21700)) == nil)
  #expect(!snapshot.allows("full", at: Date(timeIntervalSince1970: 21700)))
}
@Test func insecureURLs() {
  for url in [
    "http://example.invalid", "https://foo:bar@example.invalid", "https://example.invalid/?token",
  ] {
    #expect(throws: DawgError.self) {
      try RevenueDawg(endpoint: URL(string: url)!, environment: .sandbox, uid: "a") { ("a", "b") }
    }
  }
}
@Test func identity() async throws {
  #expect(customerHash("abc") == "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad")
  let sdk = try RevenueDawg(
    endpoint: URL(string: "https://example.invalid")!, environment: .sandbox, uid: "a"
  ) { ("b", "token") }
  await #expect(throws: DawgError.self) { try await sdk.customer() }
  await sdk.signOut()
  await #expect(throws: DawgError.self) { try await sdk.refresh() }
}
