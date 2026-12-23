import Testing
@testable import Store

private let month = PaywallPlan(
  id: "monthly", title: "Monthly", detail: "", price: "€4 / month", recurring: true)
private let lifetime = PaywallPlan(
  id: "lifetime", title: "Lifetime", detail: "", price: "€99 once", recurring: false)

@Test func noPlansMeansNoCheckout() {
  #expect(PaywallPlan.selection(nil, in: []) == nil)
}
@Test func initialSelectionFollowsOfferingOrder() {
  #expect(PaywallPlan.selection(nil, in: [month, lifetime]) == month)
  #expect(PaywallPlan.selection(nil, in: [lifetime, month]) == lifetime)
}
@Test func choiceSurvivesReorderingAndNeverSwitchesSilently() {
  #expect(PaywallPlan.selection(month.id, in: [lifetime, month]) == month)
  #expect(PaywallPlan.selection(month.id, in: [lifetime]) == nil)
}
