#!/bin/bash
set -e
cd "$(dirname "$0")"
NAME="Claude Usage"
DEST="${1:-/Applications}/$NAME.app"
rm -rf "$DEST"
cp -R node_modules/electron/dist/Electron.app "$DEST"
R="$DEST/Contents/Resources"
mkdir -p "$R/app"
cp main.js usage.js preload.js index.html package.json "$R/app/"
cp -R fonts "$R/app/fonts"
rm -f "$R/electron.icns"
ICONSET=$(mktemp -d)/icon.iconset; mkdir -p "$ICONSET"
for s in 16 32 128 256 512; do
  sips -z $s $s build/icon.png --out "$ICONSET/icon_${s}x${s}.png" >/dev/null
  sips -z $((s*2)) $((s*2)) build/icon.png --out "$ICONSET/icon_${s}x${s}@2x.png" >/dev/null
done
iconutil -c icns "$ICONSET" -o "$R/electron.icns"
P="$DEST/Contents/Info.plist"
mv "$DEST/Contents/MacOS/Electron" "$DEST/Contents/MacOS/$NAME"
/usr/libexec/PlistBuddy -c "Set :CFBundleExecutable '$NAME'" "$P"
/usr/libexec/PlistBuddy -c "Set :CFBundleName '$NAME'" "$P"
/usr/libexec/PlistBuddy -c "Set :CFBundleDisplayName '$NAME'" "$P" 2>/dev/null || /usr/libexec/PlistBuddy -c "Add :CFBundleDisplayName string '$NAME'" "$P"
/usr/libexec/PlistBuddy -c "Set :CFBundleIdentifier com.reframe.claude-usage" "$P"
/usr/libexec/PlistBuddy -c "Add :LSUIElement bool true" "$P" 2>/dev/null || true
codesign --force --deep --sign - "$DEST"
echo "Built $DEST"
