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
  @State private var products: [Product] = []
  @State private var status = "Loading…"
  @State private var busy = false
  #if os(visionOS)
    @Environment(\.purchase) private var present
  #endif

  var body: some View {
    VStack(alignment: .leading, spacing: 16) {
      Text("Choose a plan").font(.largeTitle.bold())
      ForEach(products) { product in
        Button {
          Task { await buy(product) }
        } label: {
          VStack(alignment: .leading) {
            Text(product.displayName + " · " + product.displayPrice).bold()
            Text(product.description)
          }
        }
      }
      Button("Restore purchases") {
        Task {
          busy = true
          defer { busy = false }
          do {
            let result = try await client.restore()
            show(result.snapshot)
            if !result.unresolved.isEmpty { status += " · Some purchases need review" }
          } catch { status = "Restore failed. Check your account." }
        }
      }
      Text(status).font(.callout)
    }
    .padding(24)
    .disabled(busy)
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
      defer { listener.cancel() }
      do {
        products = try await client.products()
        let failed = await client.retryUnfinished()
        show(try await client.refresh())
        if products.isEmpty { status = "No StoreKit products found" }
        if !failed.isEmpty { status = "Some purchases still need verification" }
        await withTaskCancellationHandler {
          await listener.value
        } onCancel: {
          listener.cancel()
        }
      } catch { status = "Check the sandbox configuration and session." }
    }
  }

  private func show(_ snapshot: Snapshot) {
    status = snapshot.entitlements.map(\.id).joined(separator: ", ")
    if status.isEmpty { status = "No active entitlements" }
  }

  private func buy(_ product: Product) async {
    busy = true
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
      case .purchased(let snapshot): show(snapshot)
      case .cancelled: status = "Cancelled"
      case .pending: status = "Awaiting approval"
      }
    } catch { status = "Purchase or verification failed. Retry unfinished purchases." }
  }
}
