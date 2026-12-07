#!/bin/bash
# Builds "Brief Me.app" next to this script. Needs Xcode command line tools (xcode-select --install).
set -euo pipefail
cd "$(dirname "$0")"
APP="Brief Me.app"
rm -rf "$APP" && mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
swiftc -O -o "$APP/Contents/MacOS/BriefMe" BriefMe.swift -framework AppKit -framework WebKit
cat > "$APP/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleName</key><string>Brief Me</string>
  <key>CFBundleIdentifier</key><string>is.uprise.briefme</string>
  <key>CFBundleExecutable</key><string>BriefMe</string>
  <key>CFBundleVersion</key><string>1</string>
  <key>CFBundleShortVersionString</key><string>0.1</string>
  <key>LSUIElement</key><true/>
  <key>CFBundleURLTypes</key><array><dict>
    <key>CFBundleURLName</key><string>is.uprise.briefme</string>
    <key>CFBundleURLSchemes</key><array><string>briefme</string></array>
  </dict></array>
  <key>LSMinimumSystemVersion</key><string>13.0</string>
</dict></plist>
PLIST
codesign --force --deep -s - "$APP"
echo "Built $APP. Drag it to Applications, or: open \"$APP\""
