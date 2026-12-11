#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
if [[ "$(uname -s)" != Darwin || "$(uname -m)" != arm64 ]]; then
  echo 'Lite macOS build requires an Apple Silicon macOS host' >&2
  exit 1
fi
if [[ "$(node -p 'process.versions.node.split(".")[0]')" != 24 || "$(node -p 'process.arch')" != arm64 ]]; then
  echo 'Lite requires Node.js 24 arm64' >&2
  exit 1
fi
root="$PWD"
out="$root/dist-lite"
app="$out/AutoMsg Lite.app"
resources="$app/Contents/Resources"
rm -rf "$app"
mkdir -p "$resources/app/scripts" "$app/Contents/MacOS"
node scripts/hot-package.cjs prepare lite
cp -R src "$resources/app/src"
cp scripts/lite-host.cjs "$resources/app/scripts/"
cp -L "$(command -v node)" "$resources/node"
node - "$resources/app/package.json" <<'NODE'
const fs=require('node:fs'),pkg=require('./package.json');
const dependencies={...pkg.dependencies};delete dependencies['electron-updater'];
fs.writeFileSync(process.argv[2],JSON.stringify({name:'automsg-lite',version:pkg.version,private:true,dependencies},null,2)+'\n');
NODE
(cd "$resources/app" && npm install --omit=dev --no-audit --no-fund)
version="$(node -p 'require("./package.json").version')"
cat > "$app/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>pet.tmd.automsg.lite</string>
<key>CFBundleName</key><string>AutoMsg Lite</string>
<key>CFBundleExecutable</key><string>AutoMsgLite</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleShortVersionString</key><string>$version</string>
<key>CFBundleVersion</key><string>$version</string>
<key>LSMinimumSystemVersion</key><string>13.0</string>
<key>LSUIElement</key><true/>
</dict></plist>
PLIST
swiftc -O -target arm64-apple-macos13.0 -framework AppKit -framework Security lite/macos/main.swift -o "$app/Contents/MacOS/AutoMsgLite"
plutil -lint "$app/Contents/Info.plist"
test "$(lipo -archs "$app/Contents/MacOS/AutoMsgLite")" = arm64
test "$(lipo -archs "$resources/node")" = arm64
"$app/Contents/MacOS/AutoMsgLite" --self-test
node scripts/package-size.cjs "$app"
archive="$out/AutoMsg-Lite-$version-mac-arm64.zip"
rm -f "$archive"
ditto -c -k --sequesterRsrc --keepParent "$app" "$archive"
ls -lh "$archive"
