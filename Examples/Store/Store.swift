import RevenueDawg
import StoreKit
import SwiftUI

@main struct SandboxStore: App {
  var body: some Scene {
    WindowGroup { SignIn() }
  }
}

// The demo accepts a short-lived sandbox credential. Real apps supply their Auth session.
struct SignIn: View {
  @State private var endpoint = ""
  @State private var uid = ""
  @State private var token = ""
  @State private var client: RevenueDawg?
  @State private var invalid = false
  var body: some View {
    if let client {
      StoreView(client: client)
      Button("Disconnect") {
        Task {
          await client.signOut()
          self.client = nil
        }
      }.padding()
    } else {
      Form {
        Text("RevenueDawg · Sandbox").font(.headline)
        TextField("Trusted HTTPS function URL", text: $endpoint)
        TextField("Firebase UID", text: $uid)
        SecureField("Short-lived sandbox ID token", text: $token)
        Button("Connect") {
          guard let url = URL(string: endpoint), !token.isEmpty else {
            invalid = true
            return
          }
          let pair = (uid, token)
          client = try? RevenueDawg(endpoint: url, environment: .sandbox, uid: uid) { pair }
          token = ""
          invalid = client == nil
        }
        if invalid { Text("Check the URL, UID and token.") }
      }.padding()
    }
  }
}

struct StoreView: View {
  let client: RevenueDawg
  @State private var configuration: PaywallConfiguration?
  @State private var products: [Product] = []
  @State private var status = ""
  @State private var active = false
  @State private var retriedDeliveries = false
  var report: PaywallEvent.Sink = PaywallEvent.log
  @State private var busy = false
  #if os(visionOS)
    @Environment(\.purchase) private var present
  #endif

  private func record(_ event: PaywallEvent) {
    report(event.attributed(to: configuration))
  }

  var body: some View {
    Paywall(
      title: "Unlock Pro",
      benefits: ["Full access to Pro features", "Restore on your other devices"],
      loadPlans: {
        let offer = try await client.paywall(entitlement: "pro")
        try Task.checkCancellation()
        var unresolved = false
        if !retriedDeliveries {
          let failed = await client.retryUnfinished()
          try Task.checkCancellation()
          retriedDeliveries = true
          unresolved = !failed.isEmpty
        }
        let snapshot = try await client.refresh(allowOffline: false)
        try Task.checkCancellation()
        configuration = offer.configuration
        products = offer.products
        show(snapshot)
        if unresolved { status = "Some purchases still need verification" }
        return offer.products.compactMap(PaywallPlan.init)
      },
      report: record,
      configuration: configuration,
      active: active, busy: busy, status: status,
      // Supply your app’s terms and privacy URLs before shipping.
      terms: nil, privacy: nil,
      purchase: { id in
        guard !active, !busy, let product = products.first(where: { $0.id == id }) else { return }
        busy = true
        Task { await buy(product) }
      },
      restore: {
        guard !busy else { return }
        busy = true
        Task {
          defer { busy = false }
          do {
            let result = try await client.restore()
            show(result.snapshot)
            if !result.unresolved.isEmpty { status = "Some purchases need review." }
            else if !active { status = "No active Pro purchase found." }
          } catch {
            record(PaywallEvent(.restoreFailed, error: error))
            status = "Restore failed. Check your account."
          }
        }
      })
    .frame(minWidth: 280, minHeight: 350)
    .task {
      let listener = client.listen { update in
        await MainActor.run {
          if case .success(let snapshot) = update {
            show(snapshot)
          } else {
            status = "Verification pending"
          }
        }
      }
      // A load failure or retry must never stop or duplicate the transaction listener.
      await withTaskCancellationHandler {
        await listener.value
      } onCancel: {
        listener.cancel()
      }
    }
  }

  private func show(_ snapshot: Snapshot) {
    active = snapshot.allows("pro")
    status = ""
  }

  private func buy(_ product: Product) async {
    defer { busy = false }
    do {
      #if os(visionOS)
        let result = try await client.purchase(product) { token in
          try await present(product, options: [.appAccountToken(token)])
        }
      #else
        let result = try await client.purchase(product)
      #endif
      switch result {
      case .purchased(let snapshot):
        show(snapshot)
        if active { record(PaywallEvent(.purchased)) }
      case .cancelled: status = "Cancelled"
      case .pending: status = "Awaiting approval"
      }
    } catch {
      record(PaywallEvent(.purchaseFailed, error: error))
      status = "Purchase or verification failed. Retry unfinished purchases."
    }
  }
}
