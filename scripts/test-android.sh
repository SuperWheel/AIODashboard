#!/usr/bin/env bash
# 安卓插件的单元测试；给出模拟器序列号时，再跑设备端测试（解包、启动引擎、文件锁、密钥）。
# 用法：bash scripts/test-android.sh [emulator-5554]
# 先运行一次 bash scripts/build-android.sh --debug，本脚本复用它编译好的动态库。
set -euo pipefail

export JAVA_HOME="${JAVA_HOME:-/opt/homebrew/opt/openjdk@17}"
export ANDROID_HOME="${ANDROID_HOME:-/opt/homebrew/share/android-commandlinetools}"
serial="${1:-}"
if [[ "$serial" && "$serial" != emulator-* ]]; then
  echo "只在模拟器上运行，不碰实体设备：$serial" >&2
  exit 2
fi

cd "$(dirname "$0")/../apps/desktop/src-tauri/gen/android"
skip=()
for target in Universal Arm64 Arm X86 X86_64; do skip+=(-x "rustBuild${target}Debug"); done
gradle() { lockf -k /tmp/aiolist-rust-gate.lock ./gradlew -q "$@" "${skip[@]}"; }

gradle :app:testUniversalDebugUnitTest
[[ "$serial" ]] || exit 0

gradle :app:assembleUniversalDebug :app:assembleUniversalDebugAndroidTest
adb="$ANDROID_HOME/platform-tools/adb"
apk=app/build/outputs/apk
"$adb" -s "$serial" install -r "$apk/universal/debug/app-universal-debug.apk"
"$adb" -s "$serial" install -r -t "$apk/androidTest/universal/debug/app-universal-debug-androidTest.apk"
"$adb" -s "$serial" logcat -c
result="$("$adb" -s "$serial" shell am instrument -w com.aiodashboard.desktop.test/androidx.test.runner.AndroidJUnitRunner)"
echo "$result"
"$adb" -s "$serial" logcat -d -s AioDeviceTest
grep -q '^OK (' <<<"$result"
