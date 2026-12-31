#!/usr/bin/env bash
# Isolated fresh AVD. Do not target an attached physical device.
set -euo pipefail
export PATH="$ANDROID_HOME/emulator:$ANDROID_HOME/platform-tools:$ANDROID_HOME/cmdline-tools/latest/bin:$PATH"
image="system-images;android-35;google_apis;x86_64"
sdkmanager --install "$image" emulator </dev/null
echo no | avdmanager create avd --name pos-test --package "$image" --device pixel_2
emulator -avd pos-test -port 5556 -no-window -no-boot-anim -no-snapshot -noaudio -gpu swiftshader_indirect >"$RUNNER_TEMP/avd.log" 2>&1 &
export ANDROID_SERIAL=emulator-5556
trap 'adb emu kill || true' EXIT
timeout 300 bash -c 'until adb shell getprop sys.boot_completed 2>/dev/null | grep -q 1; do sleep 3; done'
adb shell input keyevent 82
adb shell svc wifi disable
adb shell svc data disable
adb install native/android/app/build/outputs/apk/debug/app-debug.apk
adb shell am start -W -n com.neglegere.pos/.MainActivity
sleep 12
adb exec-out screencap -p >"$RUNNER_TEMP/launch.png"
adb shell pidof com.neglegere.pos
