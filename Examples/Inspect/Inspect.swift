import Foundation
import RevenueDawg

@main struct Inspect {
  static func main() async throws {
    let env = ProcessInfo.processInfo.environment
    guard let base = env["RD_URL"], let url = URL(string: base), let uid = env["RD_UID"],
      let token = readLine(), !token.isEmpty
    else {
      print("Set RD_URL and RD_UID, and supply a sandbox ID token on standard input.")
      return
    }
    let client = try RevenueDawg(endpoint: url, environment: .sandbox, uid: uid) { (uid, token) }
    _ = try await client.customer()
    let snapshot = try await client.refresh(allowOffline: false)
    for item in snapshot.entitlements { print(item.id, item.product, item.state) }
    for item in snapshot.balances { print(item.id, item.balance) }
    if snapshot.entitlements.isEmpty && snapshot.balances.isEmpty { print("No purchases yet.") }
    await client.signOut()
  }
}
