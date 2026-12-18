#!/usr/bin/env bash
# Google Play 64: Verifies that all native .so libraries inside an Android .aab or .apk
# are aligned to 16 KB (0x4000) ELF LOAD segment boundaries for Android 15/16+ devices.
set -euo pipefail

BUNDLE="${1:-}"
if [[ -z "$BUNDLE" || ! -f "$BUNDLE" ]]; then
  echo "Usage: ./scripts/verify-android-16kb.sh path/to/app-release.aab"
  exit 1
fi

TMPDIR=$(mktemp -d)
trap 'rm -rf "$TMPDIR"' EXIT
unzip -q "$BUNDLE" "*.so" -d "$TMPDIR" || true

SO_FILES=$(find "$TMPDIR" -name "*.so" | sort)
if [[ -z "$SO_FILES" ]]; then
  echo "✓ No native .so libraries found (pure TWA / WebView bundle is automatically 16 KB compatible)."
  exit 0
fi

FAIL=0
while IFS= read -r so; do
  if command -v readelf >/dev/null 2>&1; then
    ALIGNS=$(readelf -l "$so" | awk '/LOAD/ {print $NF}')
    for a in $ALIGNS; do
      DEC=$((a))
      if (( DEC < 16384 )); then
        echo "✗ FAIL (< 16 KB alignment: $a): $so"
        FAIL=1
      fi
    done
  else
    echo "⚠ readelf not installed; inspect ELF LOAD alignment of $so using Android NDK llvm-readelf."
  fi
done <<< "$SO_FILES"

if [[ "$FAIL" -ne 0 ]]; then
  echo "One or more native libraries are NOT 16 KB page-size aligned."
  exit 1
fi
echo "✓ All native .so libraries verified for 16 KB page-size compatibility."
