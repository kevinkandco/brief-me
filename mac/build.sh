#!/bin/bash
# Builds "Brief Me.app" next to this script. Needs Xcode command line tools (xcode-select --install).
set -euo pipefail
cd "$(dirname "$0")"
APP="Brief Me.app"
rm -rf "$APP" && mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
# One module: top-level code is only allowed in main.swift, so join the sources into it.
SRC="$(mktemp -d)/main.swift"
cat Agents.swift Presence.swift MacJobs.swift BriefMe.swift > "$SRC"
# Pin the minimum macOS. Without -target, swiftc uses the build machine's macOS (26 on GitHub's runners),
# and older Macs refuse to open the app. Build Apple silicon + Intel and join them into one universal app.
MIN_MACOS=13.0
BIN="$(mktemp -d)"
for ARCH in arm64 x86_64; do
  swiftc -O -target "$ARCH-apple-macos$MIN_MACOS" -o "$BIN/BriefMe-$ARCH" "$SRC" -framework AppKit -framework Carbon -framework WebKit -framework IOKit
done
lipo -create "$BIN/BriefMe-arm64" "$BIN/BriefMe-x86_64" -output "$APP/Contents/MacOS/BriefMe"
# The Dock icon (the signal tile), from icon.png.
ICONSET="$(mktemp -d)/AppIcon.iconset"; mkdir -p "$ICONSET"
for s in 16 32 128 256 512; do
  sips -z $s $s icon.png --out "$ICONSET/icon_${s}x${s}.png" >/dev/null
  sips -z $((s*2)) $((s*2)) icon.png --out "$ICONSET/icon_${s}x${s}@2x.png" >/dev/null
done
iconutil -c icns "$ICONSET" -o "$APP/Contents/Resources/AppIcon.icns"
cat > "$APP/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleName</key><string>Brief Me</string>
  <key>CFBundleIdentifier</key><string>is.uprise.briefme</string>
  <key>CFBundleExecutable</key><string>BriefMe</string>
  <key>CFBundleIconFile</key><string>AppIcon</string>
  <key>CFBundleVersion</key><string>1</string>
  <key>CFBundleShortVersionString</key><string>0.2</string>
  <key>LSUIElement</key><true/>
  <key>CFBundleURLTypes</key><array><dict>
    <key>CFBundleURLName</key><string>is.uprise.briefme</string>
    <key>CFBundleURLSchemes</key><array><string>briefme</string></array>
  </dict></array>
  <key>LSMinimumSystemVersion</key><string>$MIN_MACOS</string>
</dict></plist>
PLIST
codesign --force --deep -s - "$APP"
echo "Built $APP. Drag it to Applications, or: open \"$APP\""
