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
if [[ ! -f package-lock.json ]]; then
  npm install --package-lock-only --ignore-scripts --no-audit --no-fund
fi
node scripts/hot-package.cjs prepare lite
cp -R src "$resources/app/src"
cp scripts/lite-host.cjs "$resources/app/scripts/"
cp -L "$(command -v node)" "$resources/node"
node scripts/xray-release.cjs "$resources"
node scripts/lite-dependencies.cjs "$resources/app"
(cd "$resources/app" && npm ci --omit=dev --no-audit --no-fund --prefer-offline)
node scripts/trim-lite.cjs "$resources/app"
version="$(node -p 'require("./package.json").version')"
node -e 'require("fs").writeFileSync(process.argv[1],require("./src/brand.cjs"))' "$resources/AutoMsg.png"
iconset="$(mktemp -d)/AutoMsg.iconset"
mkdir -p "$iconset"
for size in 16 32 128 256 512; do
  sips -z "$size" "$size" "$resources/AutoMsg.png" --out "$iconset/icon_${size}x${size}.png" >/dev/null
  sips -z "$((size*2))" "$((size*2))" "$resources/AutoMsg.png" --out "$iconset/icon_${size}x${size}@2x.png" >/dev/null
done
iconutil -c icns "$iconset" -o "$resources/AutoMsg.icns"
rm -rf "$(dirname "$iconset")"
cat > "$app/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>pet.tmd.automsg.lite</string>
<key>CFBundleName</key><string>AutoMsg</string>
<key>CFBundleDisplayName</key><string>AutoMsg</string>
<key>CFBundleIconFile</key><string>AutoMsg.icns</string>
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
# Sign nested Mach-O code before sealing the outer bundle.
identity="-"
sign_args=(--force --sign - --timestamp=none)
work="$(mktemp -d)"
cleanup() {
  if [[ -n "${keychain:-}" ]]; then security delete-keychain "$keychain" >/dev/null 2>&1 || true; fi
  rm -rf "$work"
}
trap cleanup EXIT
if [[ -n "${MAC_CSC_LINK:-}" && -n "${APPLE_ID:-}" && -n "${APPLE_APP_SPECIFIC_PASSWORD:-}" && -n "${APPLE_TEAM_ID:-}" ]]; then
  keychain="$work/signing.keychain-db"
  keypass="$(openssl rand -hex 24)"
  printf '%s' "$MAC_CSC_LINK" | base64 -D > "$work/cert.p12"
  security create-keychain -p "$keypass" "$keychain"
  security unlock-keychain -p "$keypass" "$keychain"
  security set-keychain-settings -lut 3600 "$keychain"
  security import "$work/cert.p12" -k "$keychain" -P "${MAC_CSC_KEY_PASSWORD:-}" -T /usr/bin/codesign
  security set-key-partition-list -S apple-tool:,apple:,codesign: -s -k "$keypass" "$keychain" >/dev/null
  identity="$(security find-identity -v -p codesigning "$keychain" | awk '/Developer ID Application:/{print $2; exit}')"
  [[ -n "$identity" ]] || { echo 'Developer ID Application certificate missing' >&2; exit 1; }
  sign_args=(--force --sign "$identity" --keychain "$keychain" --timestamp --options runtime)
fi
# npm can contain native addons and executables in non-standard subdirectories.
while IFS= read -r -d '' binary; do
  if file -b "$binary" | grep -q 'Mach-O'; then
    if [[ "$binary" == "$resources/node" && "$identity" != "-" ]]; then
      cat > "$work/node-entitlements.plist" <<'ENTITLEMENTS'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict><key>com.apple.security.cs.allow-jit</key><true/></dict></plist>
ENTITLEMENTS
      codesign "${sign_args[@]}" --entitlements "$work/node-entitlements.plist" "$binary"
    else
      codesign "${sign_args[@]}" "$binary"
    fi
  fi
done < <(find "$resources" -type f \( -perm -111 -o -name '*.node' -o -name '*.dylib' -o -name '*.so' \) -print0)
codesign "${sign_args[@]}" "$app"
codesign --verify --deep --strict --verbose=2 "$app"
archive="$out/AutoMsg-Lite-$version-mac-arm64.zip"
rm -f "$archive"
ditto -c -k --sequesterRsrc --keepParent "$app" "$archive"
if [[ "$identity" != "-" ]]; then
  xcrun notarytool submit "$archive" --apple-id "$APPLE_ID" --password "$APPLE_APP_SPECIFIC_PASSWORD" --team-id "$APPLE_TEAM_ID" --wait
  xcrun stapler staple "$app"
  xcrun stapler validate "$app"
  spctl --assess --type execute --verbose=2 "$app"
  rm -f "$archive"
  ditto -c -k --sequesterRsrc --keepParent "$app" "$archive"
fi
# Test the actual distributed ZIP, not the build tree alone.
mkdir "$work/unpacked"
ditto -x -k "$archive" "$work/unpacked"
unpacked="$work/unpacked/AutoMsg Lite.app"
codesign --verify --deep --strict --verbose=2 "$unpacked"
"$unpacked/Contents/MacOS/AutoMsgLite" --self-test
"$unpacked/Contents/Resources/xray" version
if [[ "$identity" != "-" ]]; then
  xcrun stapler validate "$unpacked"
  spctl --assess --type execute --verbose=2 "$unpacked"
fi
node scripts/package-size.cjs "$unpacked"
if [[ -n "${GITHUB_OUTPUT:-}" ]]; then
  if [[ "$identity" == "-" ]]; then echo 'notarized=false' >> "$GITHUB_OUTPUT"; else echo 'notarized=true' >> "$GITHUB_OUTPUT"; fi
fi
ls -lh "$archive"
