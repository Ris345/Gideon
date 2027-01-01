#!/usr/bin/env bash
# Build Gideon.app — a signed Swift helper bundle with a stable TCC identity
# for macOS Contacts + Automation grants. macOS will prompt once per
# capability on first use; the bundle's signature is what the grants attach
# to, so they persist across restarts (unlike grants against Node).
#
# Requires: Swift compiler from Xcode Command Line Tools. If missing:
#   xcode-select --install

set -euo pipefail

cd "$(dirname "$0")/.."

OUT="Gideon.app"
BUNDLE_ID="com.gideon.helper"
BUNDLE_NAME="Gideon"
VERSION="0.1.0"
SRC="scripts/helper.swift"

# `npm run dev` passes --if-stale. Rebuilding changes the signature, which can
# make macOS ask for permissions again, so only do it when the source changed.
if [[ "${1:-}" == "--if-stale" && "$OUT/Contents/MacOS/Gideon" -nt "$SRC" && "$OUT/Contents/MacOS/Gideon" -nt "scripts/build-helper.sh" ]]; then
  exit 0
fi

if ! command -v swiftc >/dev/null 2>&1; then
  cat >&2 <<EOF
[helper] swiftc not found. Install Xcode Command Line Tools:

    xcode-select --install

Then re-run:   npm run build-helper
EOF
  exit 1
fi

if [[ ! -f "$SRC" ]]; then
  echo "[helper] source not found: $SRC" >&2
  exit 1
fi

# Rebuild cleanly so Info.plist / signing changes always take.
rm -rf "$OUT"
mkdir -p "$OUT/Contents/MacOS"

# Compile the Swift CLI into the bundle's MacOS/ directory.
swiftc -O -o "$OUT/Contents/MacOS/Gideon" "$SRC" \
  -framework Foundation -framework Contacts -framework AppKit -framework ScreenCaptureKit

# Write Info.plist. Usage descriptions are what macOS shows in the TCC
# prompts; without them the prompts are generic and sometimes rejected
# silently.
cat > "$OUT/Contents/Info.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key><string>$BUNDLE_NAME</string>
  <key>CFBundleDisplayName</key><string>$BUNDLE_NAME</string>
  <key>CFBundleIdentifier</key><string>$BUNDLE_ID</string>
  <key>CFBundleShortVersionString</key><string>$VERSION</string>
  <key>CFBundleVersion</key><string>$VERSION</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleExecutable</key><string>Gideon</string>
  <key>LSMinimumSystemVersion</key><string>14.0</string>
  <key>LSUIElement</key><true/>
  <key>NSContactsUsageDescription</key>
  <string>Gideon reads Contacts to resolve names into phone numbers for messaging.</string>
  <key>NSAppleEventsUsageDescription</key>
  <string>Gideon uses Apple Events to send iMessages via the Messages app.</string>
</dict>
</plist>
EOF

# Ad-hoc sign so TCC has a stable code-signature identity to attribute
# grants to. (A proper developer certificate isn't needed for local use.)
codesign --force --sign - --identifier "$BUNDLE_ID" "$OUT"

echo "[helper] built $OUT ($BUNDLE_ID, $VERSION)"
