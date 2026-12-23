#!/usr/bin/env bash
# Signs the Android app. Android installs only signed apps, and takes an update only when it carries the
# same signature as the app that is already on the phone.
#
#   scripts/sign-android.sh unsigned.apk PDF-Station-Android.apk [file with the expected fingerprint]
#
# Needs ANDROID_KEYSTORE_BASE64 (the key file as text) and ANDROID_KEYSTORE_PASSWORD.
set -euo pipefail
in=$1 out=$2 expected=${3:-}

key=$(mktemp)
trap 'rm -f "$key"' EXIT
printf '%s' "$ANDROID_KEYSTORE_BASE64" | tr -d '[:space:]' | base64 -d > "$key"
# A line break is easily copied along with the password.
ANDROID_KEYSTORE_PASSWORD=$(printf '%s' "$ANDROID_KEYSTORE_PASSWORD" | tr -d '[:space:]')
export ANDROID_KEYSTORE_PASSWORD

tools=$(ls -d "$ANDROID_HOME"/build-tools/* | sort -V | tail -1)
"$tools/apksigner" sign --ks "$key" --ks-type PKCS12 --ks-key-alias pdfstation \
  --ks-pass env:ANDROID_KEYSTORE_PASSWORD --v4-signing-enabled false --out "$out" "$in"

fingerprint=$("$tools/apksigner" verify --print-certs "$out" | sed -n 's/.*certificate SHA-256 digest: *//p' | sort -u)
echo "Signed $out"
echo "Certificate SHA-256: $fingerprint"
if [ -n "$expected" ] && [ "$fingerprint" != "$(tr -d '[:space:]' < "$expected")" ]; then
  echo "This is not the key that $expected names. People who have the app could not update it."
  exit 1
fi
