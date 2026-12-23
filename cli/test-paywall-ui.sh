#!/bin/bash
# Optional local check. Use isolated simulators and never install into a developer's device.
set -euo pipefail
cd "$(dirname "$0")/.."
command -v xcodegen >/dev/null || { echo "Install XcodeGen for the optional UI check." >&2; exit 1; }
scratch=$(mktemp -d "${TMPDIR:-/tmp}/RevenueDawg.XXXXXXXX")
device=""
cleanup() {
  if [[ -n "$device" ]]; then
    xcrun simctl shutdown "$device" >/dev/null 2>&1 || true
    xcrun simctl delete "$device"
    device=""
  fi
}
trap 'cleanup; rm -rf "$scratch"' EXIT
cp Examples/PaywallUI/{project.yml,Host.swift,PaywallUITests.swift} Examples/Store/{Paywall,PaywallEvents}.swift "$scratch/"
mkdir "$scratch/SDK"
cp -R Package.swift Sources Tests "$scratch/SDK/"
cd "$scratch"
xcodegen generate
xcrun simctl list runtimes --json > runtimes.json
python3 - "$@" > targets <<'PY'
import json, sys
requested = set(sys.argv[1:])
available = {r["version"]: r for r in json.load(open("runtimes.json"))["runtimes"]
             if r["identifier"].startswith("com.apple.CoreSimulator.SimRuntime.iOS-")
             and r["isAvailable"] and int(r["version"].split(".")[0]) >= 16}
if not available:
    sys.exit("No available iOS 16+ simulator runtimes.")
if requested - available.keys():
    sys.exit("Missing requested iOS runtimes: " + ", ".join(sorted(requested - available.keys())))
for version, runtime in available.items():
    if requested and version not in requested:
        continue
    phones = [d["identifier"] for d in runtime["supportedDeviceTypes"] if "iPhone" in d["identifier"]]
    if not phones:
        sys.exit("No iPhone type for iOS " + version)
    print(version, runtime["identifier"], phones[0])
PY
while read -r version runtime phone; do
  echo "Testing RevenueDawg paywall on iOS $version"
  device=$(xcrun simctl create "RevenueDawg check $version" "$phone" "$runtime")
  xcodebuild test -project PaywallCheck.xcodeproj -scheme PaywallCheck \
    -destination "platform=iOS Simulator,id=$device" -derivedDataPath "$scratch/DerivedData" \
    -parallel-testing-enabled NO -quiet </dev/null
  cleanup
  echo "Paywall passed on iOS $version"
done < targets
