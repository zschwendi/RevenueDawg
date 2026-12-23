#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
build() {
  sdk=$1
  target=$2
  out=".build/devices/$sdk"
  mkdir -p "$out"
  echo "Building RevenueDawg for $target"
  xcrun --sdk "$sdk" swiftc -swift-version 6 -warnings-as-errors -sdk "$(xcrun --sdk "$sdk" --show-sdk-path)" \
    -target "$target" -parse-as-library -emit-library -emit-module -module-name RevenueDawg \
    -emit-module-path "$out/RevenueDawg.swiftmodule" Sources/RevenueDawg/*.swift -o "$out/libRevenueDawg.dylib"
  if [ "$sdk" = iphoneos ] || [ "$sdk" = xros ]; then
    xcrun --sdk "$sdk" swiftc -swift-version 6 -warnings-as-errors -sdk "$(xcrun --sdk "$sdk" --show-sdk-path)" \
      -target "$target" -I "$out" -parse-as-library -typecheck Examples/Store/Store.swift
  fi
}
build macosx arm64-apple-macosx13.0
build iphoneos arm64-apple-ios16.0
build xros arm64-apple-xros1.0
build appletvos arm64-apple-tvos16.0
build watchos arm64_32-apple-watchos9.0
