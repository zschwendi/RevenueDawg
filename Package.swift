// swift-tools-version: 6.0
import PackageDescription

let package = Package(
  name: "RevenueDawg",
  platforms: [.iOS(.v16), .macOS(.v13), .tvOS(.v16), .watchOS(.v9), .visionOS(.v1)],
  products: [.library(name: "RevenueDawg", targets: ["RevenueDawg"])],
  targets: [
    .target(name: "RevenueDawg"),
    .testTarget(name: "RevenueDawgTests", dependencies: ["RevenueDawg"]),
  ]
)
