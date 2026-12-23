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
  let plans: [PaywallPlan]
  let active: Bool
  let busy: Bool
  let status: String
  var terms: URL? = nil
  var privacy: URL? = nil
  let purchase: (String) -> Void
  let restore: () -> Void
  @Environment(\.openURL) private var openURL
  @State private var selectedID: String?

  private let gold = Color(red: 1, green: 0.8, blue: 0.31)
  private var selection: PaywallPlan? { PaywallPlan.selection(selectedID, in: plans) }

  var body: some View {
    ScrollView {
      content.padding(.horizontal, 22).padding(.vertical, 28)
        .frame(maxWidth: 510).frame(maxWidth: .infinity)
    }
    .background(backdrop)
  }

  var backdrop: some View {
    LinearGradient(colors: [Color(red: 0.14, green: 0.13, blue: 0.22),
                            Color(red: 0.055, green: 0.055, blue: 0.08)],
                   startPoint: .topLeading, endPoint: .bottomTrailing)
  }

  var content: some View {
    VStack(spacing: 16) {
      Image(systemName: active ? "checkmark.seal.fill" : "pawprint.fill")
        .font(.system(size: 40, weight: .bold)).foregroundStyle(gold).accessibilityHidden(true)
      Text(active ? "You’re all set" : title)
        .font(.largeTitle.bold()).multilineTextAlignment(.center).accessibilityAddTraits(.isHeader)
      if !active {
        VStack(alignment: .leading, spacing: 10) {
          ForEach(benefits, id: \.self) { value in
            Label { Text(value) } icon: {
              Image(systemName: "checkmark").font(.body.bold()).foregroundStyle(gold)
            }
          }
        }.frame(maxWidth: .infinity, alignment: .leading).padding(.vertical, 6)
        ForEach(plans) { plan in
          let chosen = selection?.id == plan.id
          Button { selectedID = plan.id } label: {
            HStack(spacing: 12) {
              VStack(alignment: .leading, spacing: 5) {
                Text(plan.title).font(.headline)
                Text(plan.price).font(.body.monospacedDigit())
              }
              Spacer()
              Image(systemName: chosen ? "checkmark.circle.fill" : "circle")
                .font(.title2).foregroundStyle(chosen ? gold : .white.opacity(0.65))
            }
            .padding(16).background(.white.opacity(chosen ? 0.12 : 0.055),
                                    in: RoundedRectangle(cornerRadius: 16))
            .overlay(RoundedRectangle(cornerRadius: 16)
              .strokeBorder(chosen ? gold : .white.opacity(0.18), lineWidth: chosen ? 2 : 1))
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
            }.foregroundStyle(.black).frame(maxWidth: .infinity).padding(.vertical, 13)
              .background(gold, in: RoundedRectangle(cornerRadius: 16))
          }.buttonStyle(.plain).disabled(busy)
          if plan.recurring {
            Text("Renews automatically until canceled in your App Store account.")
              .font(.footnote).foregroundStyle(.white.opacity(0.8))
          }
        } else if !plans.isEmpty {
          Text("Plans changed. Choose a plan to continue.")
        }
      }
      if busy { ProgressView().tint(gold).accessibilityLabel("Contacting the store") }
      if !status.isEmpty { Text(status).font(.callout).accessibilityLabel(status) }
      Button("Restore purchases", action: restore)
        .buttonStyle(.plain).font(.body.weight(.semibold)).foregroundStyle(gold).disabled(busy)
      if let terms, let privacy {
        HStack(spacing: 20) {
          Button("Terms of use") { openURL(terms) }.accessibilityAddTraits(.isLink)
          Button("Privacy policy") { openURL(privacy) }.accessibilityAddTraits(.isLink)
        }.font(.footnote).buttonStyle(.plain).underline()
      }
    }.foregroundStyle(.white).multilineTextAlignment(.center).frame(maxWidth: .infinity)
  }
}
