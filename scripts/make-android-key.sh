#!/usr/bin/env bash
# Makes the key that signs the Android app, on your own computer. Nothing is sent anywhere.
# Usage: scripts/make-android-key.sh [folder]   (needs Java's keytool and openssl)
set -euo pipefail
out="${1:-$HOME/pdf-station-key}"
if [ -e "$out/key.p12" ]; then
  echo "There is a key in $out already. It was not touched." >&2
  exit 1
fi
umask 077
mkdir -p "$out"
openssl rand -hex 24 > "$out/ANDROID_KEYSTORE_PASSWORD.txt"
keytool -genkeypair -storetype PKCS12 -keystore "$out/key.p12" -storepass:file "$out/ANDROID_KEYSTORE_PASSWORD.txt" \
  -alias pdfstation -keyalg RSA -keysize 4096 -validity 10950 -dname "CN=PDF Station"
base64 < "$out/key.p12" | tr -d '\n' > "$out/ANDROID_KEYSTORE_BASE64.txt"
keytool -exportcert -keystore "$out/key.p12" -storepass:file "$out/ANDROID_KEYSTORE_PASSWORD.txt" -alias pdfstation 2>/dev/null \
  | openssl dgst -sha256 -r | cut -d' ' -f1 > "$out/signing-certificate.sha256"
cat <<TEXT

Done. In $out:
  ANDROID_KEYSTORE_BASE64.txt     copy its contents into the secret of the same name
  ANDROID_KEYSTORE_PASSWORD.txt   copy its contents into the secret of the same name
  signing-certificate.sha256      put its contents into android/signing-certificate.sha256
  key.p12                         keep this and the password somewhere safe: without them no update can be made

Never put the first two or key.p12 into the repository or into a message.
TEXT
