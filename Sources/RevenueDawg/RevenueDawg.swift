import Foundation
import StoreKit

private final class NoRedirect: NSObject, URLSessionTaskDelegate {
  func urlSession(
    _ session: URLSession, task: URLSessionTask,
    willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest,
    completionHandler: @escaping @Sendable (URLRequest?) -> Void
  ) {
    completionHandler(nil)
  }
}

/// One instance per signed-in Firebase user. Discard it on sign-out.
public actor RevenueDawg {
  public enum Outcome: Sendable {
    case purchased(Snapshot)
    case pending, cancelled
  }
  public typealias Credentials = @Sendable () async throws -> (uid: String, token: String)
  private let endpoint: URL
  private let environment: StoreEnvironment
  private let expected: String
  private let credentials: Credentials
  private let session: URLSession
  private var cached: Snapshot?
  private var closed = false
  private let offline: OfflineAccess?
  private var accountToken: UUID?
  private var generation = 0
  private var hintsDisabled = false

  /// Pass a live, local UID lookup to opt in to StoreKit-assisted cold starts.
  public init(
    endpoint: URL, environment: StoreEnvironment, uid: String,
    offlineUserID: (@Sendable () -> String?)? = nil, credentials: @escaping Credentials
  ) throws {
    let offline = offlineUserID.map {
      OfflineAccess(
        userID: $0, storage: DeviceStorage(endpoint: endpoint, environment: environment, uid: uid))
    }
    try self.init(
      endpoint: endpoint, environment: environment, uid: uid, offline: offline,
      credentials: credentials)
  }

  init(
    endpoint: URL, environment: StoreEnvironment, uid: String,
    offline: OfflineAccess?, configuration: URLSessionConfiguration = .ephemeral,
    credentials: @escaping Credentials
  ) throws {
    self.offline = offline
    guard endpoint.scheme == "https", endpoint.host != nil, endpoint.user == nil,
      endpoint.password == nil, endpoint.query == nil, endpoint.fragment == nil, !uid.isEmpty
    else { throw DawgError.invalidEndpoint }
    self.endpoint = endpoint
    self.environment = environment
    self.expected = customerHash(uid)
    self.credentials = credentials
    configuration.urlCache = nil
    configuration.httpCookieStorage = nil
    configuration.timeoutIntervalForRequest = 65
    self.session = URLSession(
      configuration: configuration, delegate: NoRedirect(), delegateQueue: nil)
  }

  private func forget() {
    generation += 1
    hintsDisabled = true
    accountToken = nil
    cached = nil
    offline?.storage.write(nil)
  }

  public func signOut() {
    closed = true
    forget()
    session.invalidateAndCancel()
  }

  private func checkUser() throws {
    guard !closed else { throw DawgError.identityChanged }
    if let offline, offline.userID().map(customerHash) != expected {
      forget()
      throw DawgError.identityChanged
    }
  }

  private func post<T: Decodable>(_ path: String, body: Data = Data("{}".utf8)) async throws -> T {
    try checkUser()
    let auth: (uid: String, token: String)
    do {
      auth = try await credentials()
    } catch DawgError.identityChanged {
      forget()
      throw DawgError.identityChanged
    }
    try checkUser()
    guard customerHash(auth.uid) == expected, !auth.token.isEmpty else {
      forget()
      throw DawgError.identityChanged
    }
    var request = URLRequest(
      url: endpoint.appendingPathComponent("v1").appendingPathComponent(path))
    request.httpMethod = "POST"
    if path == "paywall" { request.timeoutInterval = 2 }
    request.setValue("Bearer " + auth.token, forHTTPHeaderField: "Authorization")
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    request.httpBody = body
    let (data, response) = try await session.data(for: request)
    try checkUser()
    guard let http = response as? HTTPURLResponse else { throw DawgError.invalidResponse }
    guard http.statusCode == 200 else {
      if http.statusCode == 401 || http.statusCode == 403
        || path == "entitlements" && http.statusCode == 404
      {
        forget()
      } else if path != "paywall" {
        cached = nil
      }
      let error = try? JSONDecoder().decode([String: String].self, from: data)
      throw DawgError.server(http.statusCode, error?["error"] ?? "request_failed")
    }
    return try JSONDecoder().decode(T.self, from: data)
  }

  private func validate(_ customer: String, _ env: StoreEnvironment) throws {
    guard customer == expected, env == environment else {
      forget()
      throw DawgError.identityChanged
    }
  }

  public func customer() async throws -> Customer {
    let result: Customer = try await post("customer")
    try validate(result.customer, result.environment)
    if let offline {
      if let previous = accountToken ?? offline.storage.read()?.token,
        previous != result.appAccountToken
      {
        forget()
      }
      accountToken = result.appAccountToken
    }
    return result
  }

  private func remember(_ snapshot: Snapshot) throws -> Snapshot {
    try validate(snapshot.customer, snapshot.environment)
    if let cached, cached.asOf > snapshot.asOf { return cached }
    generation += 1
    cached = snapshot
    if let offline {
      let token = accountToken ?? offline.storage.read()?.token
      accountToken = token
      hintsDisabled = token == nil || snapshot.entitlements.isEmpty
      if let token, !snapshot.entitlements.isEmpty {
        offline.storage.write(
          OfflineRecord(
            token: token, customer: expected, environment: environment,
            asOf: snapshot.asOf, grants: snapshot.entitlements))
      } else {
        offline.storage.write(nil)
      }
    }
    return snapshot
  }

  /// Optional immediate UI hint while the authoritative refresh is in flight.
  public func localEntitlements() async -> Snapshot? {
    guard !closed, !hintsDisabled, let offline, offline.userID().map(customerHash) == expected,
      let record = offline.storage.read(), record.customer == expected,
      record.environment == environment, accountToken == nil || accountToken == record.token,
      cached == nil || cached?.asOf == record.asOf
    else { return nil }
    let start = generation
    let purchases = await offline.purchases()
    guard !closed, !Task.isCancelled, start == generation,
      offline.userID().map(customerHash) == expected
    else { return nil }
    return record.snapshot(matching: purchases, at: Date())
  }

  /// Offline fallback excludes balances and subscription details.
  public func refresh(allowOffline: Bool = true) async throws -> Snapshot {
    do {
      let result: Snapshot = try await post("entitlements")
      return try remember(result)
    } catch let error as URLError {
      if allowOffline, !closed, !Task.isCancelled,
        [
          .notConnectedToInternet, .networkConnectionLost, .timedOut, .cannotConnectToHost,
          .cannotFindHost, .dnsLookupFailed,
        ].contains(error.code)
      {
        if offline != nil {
          if let hint = await localEntitlements() { return hint }
        } else if let hint = cached?.offline(at: Date()) {
          return hint
        }
      }
      throw error
    }
  }

  public func products(offering: String = "default") async throws -> [Product] {
    let catalog = try await customer().catalog
    guard let ids = catalog.offerings.first(where: { $0.id == offering })?.products else {
      throw DawgError.unknownProduct
    }
    let available = try await Product.products(for: ids)
    return ids.compactMap { id in available.first { $0.id == id } }
  }

  /// Optional presentation endpoint. Supports a backend without a remote paywall document.
  public func paywallConfiguration(placement: String = "default") async throws
    -> PaywallConfiguration
  {
    let body = try JSONEncoder().encode(["placement": placement])
    return try await post("paywall", body: body)
  }

  /// Fetch only products for the app's expected grant. Invalid or disabled variants keep local copy.
  public func paywall(
    placement: String = "default", entitlement: String,
    fallbackOffering: String = "default"
  ) async throws
    -> (configuration: PaywallConfiguration?, products: [Product])
  {
    let catalog = try await customer().catalog
    var choice: PaywallConfiguration?
    do {
      let config = try await paywallConfiguration(placement: placement)
      if config.accepts(placement: placement, entitlement: entitlement, catalog: catalog) {
        choice = config
      }
    } catch DawgError.server(let status, _) where status != 401 && status != 403 {
      // The optional endpoint may be unavailable on an earlier backend.
    } catch is DecodingError {
      // Unsupported layout or malformed data. Use the built-in presentation.
    } catch let error as URLError where error.code != .cancelled {
      // The authenticated catalog already contains the default offering.
    }
    try Task.checkCancellation()
    try checkUser()
    func fetch(_ ids: [String]) async throws -> [Product] {
      let available = try await Product.products(for: ids)
      return ids.compactMap { id in
        available.first { product in
          guard product.id == id else { return false }
          let kind = catalog.products.first { $0.id == id }?.type
          return (product.type == .nonConsumable && kind == "nonConsumable")
            || (product.type == .autoRenewable && kind == "subscription"
              && product.subscription != nil)
        }
      }
    }
    if let variant = choice?.variant,
      let ids = catalog.paywallProducts(variant.offering, entitlement: entitlement)
    {
      let products = try await fetch(ids)
      try checkUser()
      if !products.isEmpty { return (choice, products) }
      if variant.offering == fallbackOffering { return (nil, []) }
    }
    guard let ids = catalog.paywallProducts(fallbackOffering, entitlement: entitlement) else {
      throw DawgError.unknownProduct
    }
    let products = try await fetch(ids)
    try checkUser()
    return (nil, products)
  }

  @discardableResult
  public func submit(_ result: VerificationResult<Transaction>) async throws -> Snapshot {
    guard case .verified(let transaction) = result else { throw DawgError.unverified }
    let data = try JSONEncoder().encode(["signedTransaction": result.jwsRepresentation])
    let snapshot: Snapshot = try await post("verify", body: data)
    let accepted = try remember(snapshot)
    await transaction.finish()
    return accepted
  }

  #if !os(visionOS)
    public func purchase(_ product: Product) async throws -> Outcome {
      try await purchase(product) { token in
        try await product.purchase(options: [.appAccountToken(token)])
      }
    }
  #endif

  /// Use SwiftUI's environment purchase action for presentation in a visionOS scene.
  public func purchase(
    _ product: Product, present: @MainActor @Sendable (UUID) async throws -> Product.PurchaseResult
  ) async throws -> Outcome {
    let identity = try await customer()
    guard identity.catalog.products.contains(where: { $0.id == product.id }) else {
      throw DawgError.unknownProduct
    }
    switch try await present(identity.appAccountToken) {
    case .success(let result): return .purchased(try await submit(result))
    case .pending: return .pending
    case .userCancelled: return .cancelled
    @unknown default: throw DawgError.unsupportedResult
    }
  }

  /// Retain and cancel this task when the active user changes.
  public nonisolated func listen(
    _ receive: @escaping @Sendable (Result<Snapshot, Error>) async -> Void
  ) -> Task<Void, Never> {
    Task {
      for await result in Transaction.updates {
        if Task.isCancelled { return }
        do { await receive(.success(try await submit(result))) } catch {
          await receive(.failure(error))
        }
      }
    }
  }

  /// Call once at launch, after starting the listener. Failed deliveries stay unfinished.
  public func retryUnfinished() async -> [String] {
    var failures = [String]()
    for await result in Transaction.unfinished {
      do { try await submit(result) } catch {
        failures.append(String(result.unsafePayloadValue.id))
      }
    }
    return failures
  }

  /// User-initiated only. Reports unresolved transactions instead of silently transferring them.
  public func restore() async throws -> (snapshot: Snapshot, unresolved: [String]) {
    try await AppStore.sync()
    _ = try await customer()
    var failures = await retryUnfinished()
    for await result in Transaction.currentEntitlements {
      do { try await submit(result) } catch {
        failures.append(String(result.unsafePayloadValue.id))
      }
    }
    return (try await refresh(allowOffline: false), Array(Set(failures)).sorted())
  }

  /// Generate and persist one UUID per intended spend. Reuse that UUID for every retry.
  public func spend(_ entitlement: String, amount: Int, key: UUID) async throws -> SpendReceipt {
    struct Spend: Encodable {
      let entitlement: String
      let amount: Int
      let key: UUID
    }
    let body = try JSONEncoder().encode(Spend(entitlement: entitlement, amount: amount, key: key))
    let receipt: SpendReceipt = try await post("spend", body: body)
    cached = nil
    return receipt
  }
}
