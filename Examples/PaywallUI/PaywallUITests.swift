import XCTest

@MainActor final class PaywallUITests: XCTestCase {
  private func launch(_ scenario: String) -> XCUIApplication {
    continueAfterFailure = false
    let app = XCUIApplication()
    app.launchArguments = [scenario]
    app.launch()
    return app
  }

  private func expectBuy(_ app: XCUIApplication, afterRetry: Bool = false) {
    let buy = app.buttons["paywall.buy"]
    XCTAssertTrue(buy.waitForExistence(timeout: 10))
    if !buy.isHittable { app.swipeUp() }
    XCTAssertTrue(buy.isEnabled && buy.isHittable)
    XCTAssertFalse(app.buttons["paywall.retry"].exists)
    let expected =
      afterRetry
      ? "paywall_requested,paywall_load_failed,paywall_retry,paywall_rendered"
      : "paywall_requested,paywall_rendered"
    let predicate = NSPredicate(format: "label == %@", expected)
    let match = XCTNSPredicateExpectation(predicate: predicate, object: app.staticTexts["events"])
    XCTAssertEqual(XCTWaiter.wait(for: [match], timeout: 5), .completed)
  }

  func testBuyButtonRenders() {
    expectBuy(launch("--available"))
  }

  func testRetryRecoversFromEmptyPlansStoreKitErrorAndTimeout() {
    for scenario in ["--empty", "--error", "--hang"] {
      let app = launch(scenario)
      let retry = app.buttons["paywall.retry"]
      XCTAssertTrue(retry.waitForExistence(timeout: 10), scenario)
      XCTAssertTrue(app.buttons["paywall.restore"].isEnabled)
      XCTAssertFalse(app.buttons["paywall.buy"].exists)
      XCTAssertEqual(app.staticTexts["events"].label, "paywall_requested,paywall_load_failed")
      retry.tap()
      expectBuy(app, afterRetry: true)
      app.terminate()
    }
  }

  func testRemoteCopyAndCheckoutUseTheSameVariant() {
    let app = launch("--variant")
    expectBuy(app)
    XCTAssertTrue(app.staticTexts["Pro everywhere"].exists)
    XCTAssertTrue(app.staticTexts["All Pro features"].exists)
    XCTAssertFalse(app.staticTexts["Unlock Pro"].exists)
    XCTAssertEqual(app.staticTexts["variants"].label, "short")
    app.buttons["paywall.buy"].tap()
    let match = XCTNSPredicateExpectation(
      predicate: NSPredicate(format: "label == %@", "short,short"),
      object: app.staticTexts["variants"])
    XCTAssertEqual(XCTWaiter.wait(for: [match], timeout: 5), .completed)
    XCTAssertTrue(app.staticTexts["events"].label.hasSuffix("paywall_purchased"))
  }

  func testOfflineKeychainSurvivesRelaunchAndClearsAtSignOut() {
    let first = launch("--save-hint")
    XCTAssertTrue(first.staticTexts["Saved"].waitForExistence(timeout: 10))
    first.terminate()
    let next = launch("--recover-hint")
    XCTAssertTrue(next.staticTexts["Recovered and cleared"].waitForExistence(timeout: 10))
  }

  func testActiveCustomerHasNoCheckout() {
    let app = launch("--active")
    XCTAssertTrue(app.staticTexts["paywall.active"].waitForExistence(timeout: 10))
    XCTAssertFalse(app.buttons["paywall.buy"].exists)
    XCTAssertFalse(app.staticTexts["events"].label.contains("paywall_rendered"))
  }
}
