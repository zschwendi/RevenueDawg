import RevenueDawg
import StoreKit
import SwiftUI

/// Display data only. Only the SDK and a verified snapshot determine access.
struct PaywallPlan: Identifiable, Equatable {
  let id: String
  let title: String
  let detail: String
  let price: String
  let recurring: Bool

  init(id: String, title: String, detail: String, price: String, recurring: Bool) {
    self.id = id
    self.title = title
    self.detail = detail
    self.price = price
    self.recurring = recurring
  }

  init?(_ product: Product) {
    let billing: String
    switch product.type {
    case .autoRenewable:
      guard let period = product.subscription?.subscriptionPeriod else { return nil }
      billing = "\(product.displayPrice) / \(period.formatted(product.subscriptionPeriodFormatStyle))"
    case .nonConsumable:
      billing = "\(product.displayPrice) once"
    default:
      return nil
    }
    self.init(id: product.id, title: product.displayName, detail: product.description,
              price: billing, recurring: product.type == .autoRenewable)
  }

  static func selection(_ id: String?, in plans: [Self]) -> Self? {
    guard let id else { return plans.first }
    return plans.first { $0.id == id }
  }
}

/// A native, app-owned screen. Use one offering whose plans unlock the same benefit.
struct Paywall: View {
  let title: String
  let benefits: [String]
  let loadPlans: @MainActor () async throws -> [PaywallPlan]
  var report: PaywallEvent.Sink = PaywallEvent.log
  var loadTimeout: Duration = .seconds(20)
  var configuration: PaywallConfiguration? = nil
  private var compact: Bool { configuration?.variant?.layout == .compact }
  let active: Bool
  let busy: Bool
  let status: String
  var terms: URL? = nil
  var privacy: URL? = nil
  let purchase: (String) -> Void
  let restore: () -> Void
  @Environment(\.openURL) private var openURL
  @State private var selectedID: String?
  @State private var load = PaywallLoad()
  @State private var reportedOutcome = false
  private var plans: [PaywallPlan] { load.plans }

  private let blue = Color(red: 0.035, green: 0.33, blue: 0.84)
  private let ink = Color(red: 0.045, green: 0.105, blue: 0.22)
  private let secondaryInk = Color(red: 0.28, green: 0.36, blue: 0.47)
  private var selection: PaywallPlan? { PaywallPlan.selection(selectedID, in: plans) }

  var body: some View {
    ScrollView {
      content.padding(.horizontal, 22).padding(.vertical, compact ? 14 : 28)
        .frame(maxWidth: 510).frame(maxWidth: .infinity)
    }
    .background(backdrop)
    .onAppear { report(PaywallEvent(.requested)) }
    .onDisappear { reportedOutcome = false }
    .task(id: load.request) {
      guard let id = load.request else { return }
      do {
        let available = try await loadPlans()
        guard !Task.isCancelled else { return }
        finish(.success(available), for: id)
      } catch {
        guard !Task.isCancelled else { return }
        finish(.failure(error), for: id)
      }
    }
    .task(id: load.request) {
      guard let id = load.request else { return }
      do { try await Task.sleep(for: loadTimeout) } catch { return }
      guard !Task.isCancelled else { return }
      finish(.failure(PlanFailure.timeout), for: id)
    }
  }

  private func finish(_ result: Result<[PaywallPlan], Error>, for id: Int) {
    if let event = load.finish(result, for: id) { report(event) }
  }

  private func outcome(_ kind: PaywallEvent.Kind) {
    guard !reportedOutcome else { return }
    reportedOutcome = true
    report(PaywallEvent(kind))
  }

  var backdrop: some View { Color.white }

  var content: some View {
    VStack(spacing: compact ? 10 : 16) {
      if !compact || active {
        Image(systemName: active ? "checkmark.seal.fill" : "pawprint.fill")
          .font(.system(size: 40, weight: .bold)).foregroundStyle(blue).accessibilityHidden(true)
      }
      Text(active ? "You’re all set" : (configuration?.variant?.title ?? title))
        .font(compact ? .title2.bold() : .largeTitle.bold()).multilineTextAlignment(.center).accessibilityAddTraits(.isHeader)
      if active {
        Text("Pro is active on this account.")
          .accessibilityIdentifier("paywall.active")
          .onAppear { outcome(.alreadyActive) }
      } else {
        VStack(alignment: .leading, spacing: 10) {
          ForEach(configuration?.variant?.benefits ?? benefits, id: \.self) { value in
            Label { Text(value) } icon: {
              Image(systemName: "checkmark").font(.body.bold()).foregroundStyle(blue)
            }
          }
        }.multilineTextAlignment(.leading).frame(maxWidth: .infinity, alignment: .leading).padding(.vertical, 6)
        if load.loading {
          ProgressView("Loading plans…").tint(blue).accessibilityIdentifier("paywall.loading")
        } else if plans.isEmpty {
          Text("We couldn’t load the plans. Check your connection and try again.")
            .font(.callout).accessibilityIdentifier("paywall.unavailable")
          Button("Retry") {
            guard !busy, load.retry() else { return }
            report(PaywallEvent(.retry))
          }
          .buttonStyle(.borderedProminent).tint(blue).disabled(busy)
          .accessibilityIdentifier("paywall.retry")
        }
        ForEach(plans) { plan in
          let chosen = selection?.id == plan.id
          Button { selectedID = plan.id } label: {
            HStack(spacing: 12) {
              VStack(alignment: .leading, spacing: 5) {
                Text(plan.title).font(.headline)
                Text(plan.price).font(.body.monospacedDigit()).foregroundStyle(secondaryInk)
              }
              Spacer()
              Image(systemName: chosen ? "checkmark.circle.fill" : "circle")
                .font(.title2).foregroundStyle(chosen ? blue : secondaryInk.opacity(0.65))
            }
            .multilineTextAlignment(.leading)
            .padding(16).background(chosen ? blue.opacity(0.055) : Color.white,
                                    in: RoundedRectangle(cornerRadius: 16))
            .overlay(RoundedRectangle(cornerRadius: 16)
              .strokeBorder(chosen ? blue : ink.opacity(0.18), lineWidth: chosen ? 2 : 1))
          }
          .buttonStyle(.plain).accessibilityAddTraits(chosen ? .isSelected : [])
          .disabled(busy)
        }
        if let plan = selection {
          if !plan.detail.isEmpty { Text(plan.detail).font(.subheadline) }
          Button {
            guard !busy, !active, selection?.id == plan.id else { return }
            purchase(plan.id)
          } label: {
            VStack(spacing: 3) {
              Text(plan.recurring ? "Subscribe" : "Buy once").font(.headline)
              Text(plan.price).font(.subheadline.weight(.medium))
            }.foregroundStyle(.white).frame(maxWidth: .infinity).padding(.vertical, 13)
              .background(blue, in: RoundedRectangle(cornerRadius: 16))
          }.buttonStyle(.plain).disabled(busy)
            .accessibilityIdentifier("paywall.buy")
            .background {
              // Count a laid-out checkout control, never a fetch or an empty shell.
              GeometryReader { bounds in
                Color.clear.task(id: bounds.size) {
                  guard bounds.size.width > 0, bounds.size.height > 0 else { return }
                  await Task.yield()
                  guard !Task.isCancelled else { return }
                  outcome(.rendered)
                }
              }
            }
          if plan.recurring {
            Text("Renews automatically until canceled in your App Store account.")
              .font(.footnote).foregroundStyle(secondaryInk)
          }
        } else if !plans.isEmpty {
          Text("Plans changed. Choose a plan to continue.")
        }
      }
      if busy { ProgressView().tint(blue).accessibilityLabel("Contacting the store") }
      if !status.isEmpty { Text(status).font(.callout).accessibilityLabel(status) }
      Button("Restore purchases", action: restore)
        .buttonStyle(.plain).font(.body.weight(.semibold)).foregroundStyle(blue).disabled(busy)
        .accessibilityIdentifier("paywall.restore")
      if let terms, let privacy {
        HStack(spacing: 20) {
          Button("Terms of use") { openURL(terms) }.accessibilityAddTraits(.isLink)
          Button("Privacy policy") { openURL(privacy) }.accessibilityAddTraits(.isLink)
        }.font(.footnote).buttonStyle(.plain).foregroundStyle(secondaryInk).underline()
      }
    }.foregroundStyle(ink).multilineTextAlignment(.center).frame(maxWidth: .infinity)
  }
}
