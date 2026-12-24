#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
[[ $(uname -s) == Linux && $(uname -m) == aarch64 ]] || { echo 'Build on Linux ARM64' >&2; exit 1; }
node -e "require('./scripts/lite-host.cjs').requireNode26(); if(process.arch!=='arm64')process.exit(1)"
version=$(node -p "require('./package.json').version")
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
stage=$work/app
mkdir -p "$stage/scripts" "$work/test" dist-lite
node scripts/hot-package.cjs prepare lite
cp -R src deploy README.md LICENSE "$stage/"
cp scripts/{lite-host,vps-restore}.cjs "$stage/scripts/"
node scripts/lite-dependencies.cjs "$stage"
(cd "$stage" && npm ci --omit=dev --no-audit --no-fund --prefer-offline)
node scripts/trim-lite.cjs "$stage"
archive="dist-lite/AutoMsg-Lite-$version-linux-arm64.tar.gz"
tar -czf "$archive" -C "$stage" .
tar -xzf "$archive" -C "$work/test"
cd "$work/test"
test ! -e node
node scripts/lite-host.cjs --self-test
node -e "require('./scripts/vps-restore.cjs')"
bash deploy/install-ubuntu.sh --check
