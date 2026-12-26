#!/bin/bash
# Run from macOS. The release contains the same single-page build as the browser edition.
set -euo pipefail
cd "$(dirname "$0")/.."
root="$PWD"
out="$root/release"
version="$(node -p 'require("./src-tauri/tauri.conf.json").version')"
platform="${1:-all}"
case "$platform" in all|mac|win) ;; *) echo "Usage: bash scripts/desktop.sh [mac|win|all]" >&2; exit 2 ;; esac
npm run build
mkdir -p "$out"
work="$(mktemp -d "${TMPDIR:-/tmp}/CollageFlow-build.XXXXXXXX")"
trap 'rm -rf -- "$work"' EXIT
export CARGO_TARGET_DIR="${CARGO_TARGET_DIR:-$work/target}"
export MACOSX_DEPLOYMENT_TARGET=14.0
cd src-tauri

if [[ "$platform" != win ]]; then
  cargo build --locked --release --target aarch64-apple-darwin --target x86_64-apple-darwin
  contents="$work/image/CollageFlow.app/Contents"
  mkdir -p "$contents/MacOS" "$contents/Resources"
  cp icons/icon.icns "$contents/Resources/CollageFlow.icns"
  lipo -create "$CARGO_TARGET_DIR"/{aarch64,x86_64}-apple-darwin/release/collageflow -output "$contents/MacOS/CollageFlow"
  chmod 755 "$contents/MacOS/CollageFlow"
  lipo "$contents/MacOS/CollageFlow" -verify_arch arm64 x86_64
  cat > "$contents/Info.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleExecutable</key><string>CollageFlow</string>
  <key>CFBundleIconFile</key><string>CollageFlow.icns</string>
  <key>CFBundleIdentifier</key><string>app.collageflow.editor</string>
  <key>CFBundleName</key><string>CollageFlow</string>
  <key>CFBundleDisplayName</key><string>CollageFlow</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>$version</string>
  <key>CFBundleVersion</key><string>$version</string>
  <key>CFBundleInfoDictionaryVersion</key><string>6.0</string>
  <key>CFBundleDevelopmentRegion</key><string>zh_CN</string>
  <key>CFBundleLocalizations</key><array><string>zh_CN</string><string>en</string></array>
  <key>LSMinimumSystemVersion</key><string>$MACOSX_DEPLOYMENT_TARGET</string>
  <key>LSApplicationCategoryType</key><string>public.app-category.graphics-design</string>
  <key>NSHighResolutionCapable</key><true/>
</dict></plist>
EOF
  plutil -lint "$contents/Info.plist"
  codesign --force --sign - --timestamp=none "$work/image/CollageFlow.app"
  codesign --verify --deep --strict --all-architectures "$work/image/CollageFlow.app"
  ln -s /Applications "$work/image/Applications"
  hdiutil create -quiet -volname CollageFlow -format UDZO -fs HFS+ -srcfolder "$work/image" "$work/CollageFlow.dmg"
  hdiutil verify -quiet "$work/CollageFlow.dmg"
  mv "$work/CollageFlow.dmg" "$out/CollageFlow-$version-macOS-universal.dmg"
fi

if [[ "$platform" != mac ]]; then
  XWIN_ARCH=x86_64 cargo-xwin build --locked --release --target x86_64-pc-windows-msvc
  cp "$CARGO_TARGET_DIR/x86_64-pc-windows-msvc/release/collageflow.exe" "$work/CollageFlow.exe"
  file "$work/CollageFlow.exe" | grep 'PE32+ executable (GUI) x86-64'
  mv "$work/CollageFlow.exe" "$out/CollageFlow-$version-Windows-x64.exe"
fi
ls -lh "$out"
