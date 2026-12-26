#!/bin/bash
# 打包真机验证版。用法：build.sh <准备好的目录> <输出 APK>
# 目录里要有 rt/libnode_exec.so、rt/lib/（依赖库）、min/node_modules/（裁剪后的 DSH）。
# 测试用的签名文件 phone.ks 没有就新建，只用于这个验证版。
set -euo pipefail
W=$(cd "$1" && pwd); OUT=$2; HERE=$(cd "$(dirname "$0")" && pwd)
SDK=${ANDROID_HOME:-/opt/homebrew/share/android-commandlinetools}; BT=$SDK/build-tools/36.0.0; JAR=$SDK/platforms/android-36/android.jar
B=$(mktemp -d); trap 'rm -rf "$B"' EXIT; mkdir -p "$B"/{cls,stage/lib/arm64-v8a,stage/assets,t1/app,t2}
cp "$W/rt/libnode_exec.so" "$B/stage/lib/arm64-v8a/"
cp -R "$W/min/node_modules" "$B/t1/app/"; cp -R "$HERE/engine" "$B/t1/app/"
COPYFILE_DISABLE=1 tar --format ustar -cf "$B/stage/assets/app.tar" -C "$B/t1" app
cp -R "$W/rt/lib" "$B/t2/rtlib"; COPYFILE_DISABLE=1 tar --format ustar -cf "$B/stage/assets/lib.tar" -C "$B/t2" rtlib
cat "$B"/stage/assets/*.tar | shasum -a 256 | cut -c1-16 > "$B/stage/assets/version"
javac -nowarn --release 17 -cp "$JAR" -d "$B/cls" "$HERE"/src/aio/spike/*.java
"$BT/d8" --release --min-api 30 --lib "$JAR" --output "$B/stage" $(find "$B/cls" -name '*.class')
"$BT/aapt2" link -o "$B/base.apk" -I "$JAR" --manifest "$HERE/AndroidManifest.xml"
(cd "$B/stage" && zip -q -9 -r ../base.apk classes.dex lib assets)
"$BT/zipalign" -f -P 16 4 "$B/base.apk" "$B/al.apk"
[ -f "$W/phone.ks" ] || keytool -genkeypair -keystore "$W/phone.ks" -storepass android -keypass android -alias t -keyalg RSA -validity 3650 -dname CN=spike
"$BT/apksigner" sign --ks "$W/phone.ks" --ks-pass pass:android --out "$OUT" "$B/al.apk"; rm -f "$OUT.idsig"
ls -l "$OUT"; shasum -a 256 "$OUT"
