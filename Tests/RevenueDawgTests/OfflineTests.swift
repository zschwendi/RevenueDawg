import Foundation
import Testing

@testable import RevenueDawg

private let account = UUID()
private let owner = customerHash("alice")
private let grant = Entitlement(id: "pro", until: nil, product: "forever", state: "active")
private let purchase = LocalPurchase(
  product: "forever", token: account, environment: .sandbox,
  subscription: false, expires: nil)

private final class MemoryStore: OfflineStorage, @unchecked Sendable {
  private let lock = NSLock()
  private var item: OfflineRecord?
  func read() -> OfflineRecord? { lock.withLock { item } }
  func write(_ record: OfflineRecord?) { lock.withLock { item = record } }
}

// Exercise the real SDK request, decode, persistence and re-launch path entirely in process.
private final class Fixture: URLProtocol, @unchecked Sendable {
  override class func canInit(with request: URLRequest) -> Bool { true }
  override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
  override func stopLoading() {}
  override func startLoading() {
    let url = request.url!
    let data: Data
    var status = 200
    switch url.lastPathComponent {
    case "customer":
      data = try! JSONEncoder().encode(
        Customer(
          customer: owner, environment: .sandbox,
          appAccountToken: account, catalog: Catalog(products: [], offerings: [])))
    case "entitlements":
      if url.path.hasPrefix("/offline/") {
        client?.urlProtocol(self, didFailWithError: URLError(.timedOut))
        return
      }
      if url.path.hasPrefix("/denied/") { status = 403 }
      let response = Snapshot(
        customer: owner, environment: .sandbox,
        asOf: Int64(Date().timeIntervalSince1970 * 1000) - 1000,
        entitlements: url.path.hasPrefix("/revoked/") ? [] : [grant], subscriptions: [],
        balances: [Balance(id: "coins", balance: 10)])
      data = try! JSONEncoder().encode(response)
    default:
      status = 404
      data = Data()
    }
    client?.urlProtocol(
      self,
      didReceive: HTTPURLResponse(
        url: url, statusCode: status,
        httpVersion: nil, headerFields: nil)!, cacheStoragePolicy: .notAllowed)
    client?.urlProtocol(self, didLoad: data)
    client?.urlProtocolDidFinishLoading(self)
  }
}

private func sdk(
  _ store: MemoryStore, route: String, uid: String = "alice",
  current: String = "alice", purchases: [LocalPurchase] = [purchase]
) throws -> RevenueDawg {
  let config = URLSessionConfiguration.ephemeral
  config.protocolClasses = [Fixture.self]
  return try RevenueDawg(
    endpoint: URL(string: "https://example.invalid/" + route)!,
    environment: .sandbox, uid: uid,
    offline: OfflineAccess(
      userID: { current }, storage: store,
      purchases: { purchases }), configuration: config
  ) { (uid, "test") }
}

@Test func coldStartRequiresPreviousServerGrantAndCurrentStoreKitProof() async throws {
  let store = MemoryStore()
  let first = try sdk(store, route: "online")
  #expect(await first.localEntitlements() == nil)
  _ = try await first.customer()
  let live = try await first.refresh()
  #expect(!live.isOffline && live.balances.count == 1)
  let next = try sdk(store, route: "offline")
  let immediate = await next.localEntitlements()
  #expect(immediate?.allows("pro") == true)
  let result = try await next.refresh()
  #expect(result.isOffline && result.asOf == live.asOf)
  #expect(result.balances.isEmpty && result.subscriptions.isEmpty)
  await #expect(throws: URLError.self) { try await next.refresh(allowOffline: false) }
  let missing = try sdk(store, route: "offline", purchases: [])
  await #expect(throws: URLError.self) { try await missing.refresh() }
  let switched = try sdk(store, route: "offline", current: "bob")
  #expect(await switched.localEntitlements() == nil)
  let other = try sdk(store, route: "offline", uid: "bob", current: "bob")
  #expect(await other.localEntitlements() == nil)
  await next.signOut()
  #expect(store.read() == nil)
  #expect(await next.localEntitlements() == nil)
}

@Test func serverRemovalAndDenialClearOfflineHints() async throws {
  for route in ["revoked", "denied"] {
    let store = MemoryStore()
    let first = try sdk(store, route: "online")
    _ = try await first.customer()
    _ = try await first.refresh()
    #expect(store.read() != nil)
    let next = try sdk(store, route: route)
    if route == "denied" {
      await #expect(throws: DawgError.self) { try await next.refresh() }
    } else {
      let result = try await next.refresh()
      #expect(!result.allows("pro"))
    }
    #expect(store.read() == nil)
    #expect(await next.localEntitlements() == nil)
  }
}

@Test func deviceStorageIsIsolatedByAccountEnvironmentAndEndpoint() {
  let host = URL(string: "https://example.invalid")!
  let expected = DeviceStorage(endpoint: host, environment: .sandbox, uid: "alice").scope
  #expect(expected != DeviceStorage(endpoint: host, environment: .production, uid: "alice").scope)
  #expect(expected != DeviceStorage(endpoint: host, environment: .sandbox, uid: "bob").scope)
  #expect(
    expected
      != DeviceStorage(
        endpoint: host.appendingPathComponent("b"), environment: .sandbox, uid: "alice"
      ).scope)
}

@Test func offlineExpiryAndOwnershipCannotBeExtendedByStoreKit() {
  func date(_ time: Double) -> Date { Date(timeIntervalSince1970: time) }
  let record = OfflineRecord(
    token: account, customer: owner, environment: .sandbox,
    asOf: 100000, grants: [grant])
  #expect(record.snapshot(matching: [purchase], at: date(99)) == nil)
  #expect(record.snapshot(matching: [purchase], at: date(21700)) == nil)
  for wrong in [
    LocalPurchase(
      product: "forever", token: UUID(), environment: .sandbox, subscription: false, expires: nil),
    LocalPurchase(
      product: "forever", token: account, environment: .production, subscription: false,
      expires: nil),
    LocalPurchase(
      product: "other", token: account, environment: .sandbox, subscription: false, expires: nil),
    LocalPurchase(
      product: "forever", token: account, environment: .sandbox, subscription: true,
      expires: date(200)),
  ] {
    #expect(record.snapshot(matching: [wrong], at: date(100)) == nil)
  }
  for state in ["active", "grace", "revoked", "billingRetry", "expired"] {
    let sub = OfflineRecord(
      token: account, customer: owner, environment: .sandbox, asOf: 100000,
      grants: [Entitlement(id: "pro", until: 104000, product: "month", state: state)])
    let current = LocalPurchase(
      product: "month", token: account, environment: .sandbox, subscription: true,
      expires: date(102))
    #expect(
      (sub.snapshot(matching: [current], at: date(101)) != nil)
        == ["active", "grace"].contains(state))
    #expect((sub.snapshot(matching: [current], at: date(102)) != nil) == (state == "grace"))
    #expect(sub.snapshot(matching: [current], at: date(104)) == nil)
  }
}
