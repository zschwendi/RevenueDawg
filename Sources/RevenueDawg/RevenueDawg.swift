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

  public init(
    endpoint: URL, environment: StoreEnvironment, uid: String, credentials: @escaping Credentials
  ) throws {
    guard endpoint.scheme == "https", endpoint.host != nil, endpoint.user == nil,
      endpoint.password == nil, endpoint.query == nil, endpoint.fragment == nil, !uid.isEmpty
    else { throw DawgError.invalidEndpoint }
    self.endpoint = endpoint
    self.environment = environment
    self.expected = customerHash(uid)
    self.credentials = credentials
    let configuration = URLSessionConfiguration.ephemeral
    configuration.urlCache = nil
    configuration.httpCookieStorage = nil
    configuration.timeoutIntervalForRequest = 65
    self.session = URLSession(
      configuration: configuration, delegate: NoRedirect(), delegateQueue: nil)
  }

  public func signOut() {
    closed = true
    cached = nil
    session.invalidateAndCancel()
  }

  private func post<T: Decodable>(_ path: String, body: Data = Data("{}".utf8)) async throws -> T {
    guard !closed else { throw DawgError.identityChanged }
    let auth = try await credentials()
    guard !closed, customerHash(auth.uid) == expected, !auth.token.isEmpty else {
      cached = nil
      throw DawgError.identityChanged
    }
    var request = URLRequest(
      url: endpoint.appendingPathComponent("v1").appendingPathComponent(path))
    request.httpMethod = "POST"
    request.setValue("Bearer " + auth.token, forHTTPHeaderField: "Authorization")
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    request.httpBody = body
    let (data, response) = try await session.data(for: request)
    guard !closed else { throw DawgError.identityChanged }
    guard let http = response as? HTTPURLResponse else { throw DawgError.invalidResponse }
    guard http.statusCode == 200 else {
      cached = nil
      let error = try? JSONDecoder().decode([String: String].self, from: data)
      throw DawgError.server(http.statusCode, error?["error"] ?? "request_failed")
    }
    return try JSONDecoder().decode(T.self, from: data)
  }

  private func validate(_ customer: String, _ env: StoreEnvironment) throws {
    guard customer == expected, env == environment else {
      cached = nil
      throw DawgError.identityChanged
    }
  }

  public func customer() async throws -> Customer {
    let result: Customer = try await post("customer")
    try validate(result.customer, result.environment)
    return result
  }

  private func remember(_ snapshot: Snapshot) throws -> Snapshot {
    try validate(snapshot.customer, snapshot.environment)
    if let cached, cached.asOf > snapshot.asOf { return cached }
    cached = snapshot
    return snapshot
  }

  /// Offline fallback excludes balances and subscription details and never persists across users.
  public func refresh(allowOffline: Bool = true) async throws -> Snapshot {
    do {
      let result: Snapshot = try await post("entitlements")
      return try remember(result)
    } catch let error as URLError {
      if allowOffline, !closed,
        [.notConnectedToInternet, .networkConnectionLost, .timedOut].contains(error.code),
        let offline = cached?.offline(at: Date())
      {
        return offline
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
