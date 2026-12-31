#!/usr/bin/env bash
# Only a newly created Simulator. Never install into an existing device.
set -euo pipefail
runtime=$(xcrun simctl list -j runtimes available | jq -er '[.runtimes[] | select(.identifier | contains(".iOS-"))] | last.identifier')
device=$(xcrun simctl create POS-Test com.apple.CoreSimulator.SimDeviceType.iPhone-SE-3rd-generation "$runtime" ||
  xcrun simctl create POS-Test com.apple.CoreSimulator.SimDeviceType.iPhone-16 "$runtime")
trap 'xcrun simctl shutdown "$device" || true; xcrun simctl delete "$device"' EXIT
xcrun simctl bootstatus "$device" -b
xcrun simctl install "$device" "$RUNNER_TEMP/build/Build/Products/Debug-iphonesimulator/App.app"
xcrun simctl launch "$device" com.neglegere.pos
sleep 12
xcrun simctl io "$device" screenshot "$RUNNER_TEMP/launch.png"
