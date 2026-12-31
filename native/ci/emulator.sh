#!/usr/bin/env bash
# Isolated fresh AVD. Do not target an attached physical device.
set -euo pipefail
export PATH="$ANDROID_HOME/emulator:$ANDROID_HOME/platform-tools:$ANDROID_HOME/cmdline-tools/latest/bin:$PATH"
image="system-images;android-35;google_apis;x86_64"
sdkmanager --install "$image" emulator </dev/null
export ANDROID_AVD_HOME="$RUNNER_TEMP/avd"
mkdir -p "$ANDROID_AVD_HOME"
path="$ANDROID_AVD_HOME/pos-test.avd"
echo no | avdmanager create avd --name pos-test --package "$image" --device pixel_2 --path "$path"
sed -i "s/^disk.dataPartition.size=.*/disk.dataPartition.size=2G/" "$path/config.ini"
df -h "$HOME"
avdmanager list avd
emulator -list-avds
emulator -accel-check
export ANDROID_SERIAL=emulator-5556
adb start-server
log="$RUNNER_TEMP/avd.log"
emulator -avd pos-test -port 5556 -no-window -no-boot-anim -no-snapshot -no-audio \
  -gpu swiftshader -memory 2048 -cores 2 -camera-back none -camera-front none >"$log" 2>&1 &
pid=$!
cleanup() {
  if [[ "$?" != 0 ]]; then
    tail -80 "$log"
    adb logcat -d -t 60 AndroidRuntime:E chromium:E '*:S' || true
  fi
  adb emu kill || true
}
trap cleanup EXIT
for attempt in {1..100}; do
  kill -0 "$pid"
  if adb shell getprop sys.boot_completed 2>/dev/null | grep -q 1; then break; fi
  sleep 3
done
adb shell getprop sys.boot_completed | grep -q 1
adb shell input keyevent 82
adb shell svc wifi disable
adb shell svc data disable
adb install native/android/app/build/outputs/apk/debug/app-debug.apk
adb shell am start -W -n com.neglegere.pos/.MainActivity
sleep 12
adb exec-out screencap -p >"$RUNNER_TEMP/launch.png"
adb shell pidof com.neglegere.pos
python3 native/ci/android-ui.py
