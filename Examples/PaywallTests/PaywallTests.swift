import Foundation
import StoreKit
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

@Test func timeoutIgnoresLateResultsAndPreventsOverlappingRetries() {
  var load = PaywallLoad()
  let duringLoad = load.retry()
  #expect(!duringLoad)
  let timedOut = load.finish(.failure(PlanFailure.timeout), for: 1)
  #expect(timedOut?.fields["error_code"] == "timeout")
  let afterTimeout = load.retry()
  #expect(afterTimeout)
  let duplicate = load.retry()
  #expect(!duplicate)
  #expect(load.request == 2)
  #expect(load.finish(.success([lifetime]), for: 1) == nil)
  #expect(load.plans.isEmpty)
  #expect(load.finish(.success([month]), for: 2) == nil)
  #expect(load.plans == [month])
  #expect(load.finish(.failure(PlanFailure.timeout), for: 2) == nil)
  let afterSuccess = load.retry()
  #expect(!afterSuccess)
}

@Test func emptyPlansAreRetryableAndReportOnce() {
  var load = PaywallLoad()
  let event = load.finish(.success([]), for: 1)
  #expect(!load.loading)
  #expect(event?.kind == .loadFailed)
  #expect(event?.fields["error_code"] == "no_supported_plans")
  #expect(load.finish(.success([]), for: 1) == nil)
  let afterEmpty = load.retry()
  #expect(afterEmpty)
  #expect(load.loading)
}

@Test func eventIncludesBuildAndOSButNoSensitiveErrorText() {
  let error = NSError(domain: SKErrorDomain, code: 7, userInfo: [
    NSLocalizedDescriptionKey: "example-private-detail", NSURLErrorKey: "example-private-detail"
  ])
  let event = PaywallEvent(.loadFailed, error: error)
  #expect(event.fields["error_domain"] == "storekit")
  #expect(event.fields["error_code"] == "7")
  for key in ["app_version", "app_build", "platform", "os_version"] {
    #expect(event.fields[key]?.isEmpty == false)
  }
  let untrusted = PaywallEvent(.loadFailed, error: NSError(domain: "example-private-detail", code: 5))
  #expect(untrusted.fields["error_domain"] == "other")
  #expect(!String(describing: [event, untrusted]).contains("example-private-detail"))
}
