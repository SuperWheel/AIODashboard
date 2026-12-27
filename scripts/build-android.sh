#!/usr/bin/env bash
set -euo pipefail

profile=release
case "${1:-}" in
  --debug) profile=debug; shift ;;
esac
if (( $# )); then echo "用法：bash scripts/build-android.sh [--debug]" >&2; exit 2; fi

export JAVA_HOME="${JAVA_HOME:-/opt/homebrew/opt/openjdk@17}"
export ANDROID_HOME="${ANDROID_HOME:-/opt/homebrew/share/android-commandlinetools}"
export NDK_HOME="${NDK_HOME:-$ANDROID_HOME/ndk/29.0.14206865}"
export PATH="$JAVA_HOME/bin:$PATH"
signer="$ANDROID_HOME/build-tools/36.0.0/apksigner"
for tool in "$JAVA_HOME/bin/java" "$signer" "$NDK_HOME/ndk-build"; do
  [[ -x "$tool" ]] || { echo "缺少安卓构建工具 $tool" >&2; exit 1; }
done
if [[ "${AIOLIST_ANDROID_SIGNING:-}" && "$AIOLIST_ANDROID_SIGNING" != /* ]]; then
  export AIOLIST_ANDROID_SIGNING="$PWD/$AIOLIST_ANDROID_SIGNING"
fi
if [[ "$profile" == release && ! -f "${AIOLIST_ANDROID_SIGNING:-$HOME/.config/aiolist/android-signing.properties}" ]]; then
  echo "缺少 release 签名配置，请运行 bash scripts/android-keystore.sh 或设置 AIOLIST_ANDROID_SIGNING" >&2
  exit 1
fi

cd "$(dirname "$0")/../apps/desktop"
if [[ ! -d node_modules ]]; then
  lockf -k /tmp/aiolist-frontend-gate.lock npm ci
fi
lockf -k /tmp/aiolist-frontend-gate.lock npm run build

set -- --apk --target aarch64 --config '{"build":{"beforeBuildCommand":null}}'
if [[ "$profile" == debug ]]; then set -- "$@" --debug; fi
lockf -k /tmp/aiolist-rust-gate.lock npx tauri android build "$@"

android="$PWD/src-tauri/gen/android"
# Tauri 默认使用 universal flavor，实际 ABI 由 --target 指定。
apk="$android/app/build/outputs/apk/universal/$profile/app-universal-$profile.apk"
abis="$(unzip -Z1 "$apk" | awk -F/ '/^lib\/.*\.so$/ {print $2}' | sort -u)"
[[ "$abis" == arm64-v8a ]] || { echo "APK ABI 不符合预期 ($abis)" >&2; exit 1; }
"$signer" verify --print-certs "$apk"
version="$(node -p 'require("./src-tauri/tauri.conf.json").version')"
name="AIOlist-$version-arm64"
if [[ "$profile" == debug ]]; then name="$name-debug"; fi
mkdir -p "$android/out"
out="$android/out/$name.apk"
cp "$apk" "$out"
echo "APK $out ($(wc -c < "$out" | tr -d ' ') bytes)"
echo "SHA-256 $(shasum -a 256 "$out" | cut -d ' ' -f 1)"
