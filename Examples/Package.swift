// swift-tools-version: 6.0
import PackageDescription

let package = Package(
  name: "Examples",
  platforms: [.macOS(.v13), .iOS(.v16), .visionOS(.v1)],
  dependencies: [.package(name: "RevenueDawg", path: "..")],
  targets: [
    .executableTarget(
      name: "Store", dependencies: [.product(name: "RevenueDawg", package: "RevenueDawg")],
      path: "Store"),
    .executableTarget(
      name: "Inspect", dependencies: [.product(name: "RevenueDawg", package: "RevenueDawg")],
      path: "Inspect"),
    .testTarget(name: "PaywallTests", dependencies: ["Store"], path: "PaywallTests"),
  ]
)
