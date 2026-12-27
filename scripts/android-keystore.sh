#!/usr/bin/env bash
set -euo pipefail
umask 077
export JAVA_HOME="${JAVA_HOME:-/opt/homebrew/opt/openjdk@17}"
properties="${AIOLIST_ANDROID_SIGNING:-$HOME/.config/aiolist/android-signing.properties}"
dir="$(dirname "$properties")"
store="$dir/aiolist.keystore"
for path in "$properties" "$store"; do
  if [[ -e "$path" || -L "$path" ]]; then
    echo "签名文件已存在，未修改 $path"
    exit 0
  fi
done

mkdir -p -m 700 "$dir"
if [[ "$dir" == "$HOME/.config/aiolist" ]]; then
  chmod 700 "$dir"
fi
tmp="$(mktemp -d "$dir/.signing.XXXXXX")"
trap 'rm -f "$tmp/aiolist.keystore" "$tmp/signing.properties"; rmdir "$tmp"' EXIT
AIOLIST_KEY_PASS="$(openssl rand -hex 32)"
export AIOLIST_KEY_PASS
"$JAVA_HOME/bin/keytool" -genkeypair -noprompt -alias aiolist -dname CN=AIOlist \
  -keyalg RSA -keysize 4096 -validity 10000 -storetype PKCS12 \
  -keystore "$tmp/aiolist.keystore" -storepass:env AIOLIST_KEY_PASS -keypass:env AIOLIST_KEY_PASS
cat > "$tmp/signing.properties" <<PROPERTIES
storeFile=aiolist.keystore
storePassword=$AIOLIST_KEY_PASS
keyAlias=aiolist
keyPassword=$AIOLIST_KEY_PASS
PROPERTIES
unset AIOLIST_KEY_PASS
chmod 600 "$tmp/aiolist.keystore" "$tmp/signing.properties"
# 在同一文件系统发布两个文件。并发创建时 ln 会失败，不会覆盖已有签名。
ln "$tmp/aiolist.keystore" "$store"
ln "$tmp/signing.properties" "$properties"
echo "已生成签名配置 $properties"
