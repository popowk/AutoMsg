#!/usr/bin/env bash
# Only run in a disposable, GitHub-hosted Ubuntu ARM64 runner.
set -euo pipefail
[[ ${RUNNER_ENVIRONMENT:-} == github-hosted && ${GITHUB_ACTIONS:-} == true && $EUID == 0 ]]
[[ ! -e /opt/automsg && ! -e /var/lib/automsg && ! -e /etc/systemd/system/automsg.service ]]
if id automsg >/dev/null 2>&1; then exit 1; fi
fixture=$(mktemp -d)
trap 'systemctl stop automsg 2>/dev/null || true; rm -rf "$fixture"' EXIT
export fixture
cp "$1" "$fixture/package"
version=$(tar -xOzf "$fixture/package" ./package.json | jq -er .version)
sha=$(sha256sum "$fixture/package" | cut -d' ' -f1)
printf '[{"tag_name":"v%s","draft":false,"prerelease":false,"assets":[{"name":"AutoMsg-Lite-%s-linux-arm64.tar.gz","digest":"sha256:%s","state":"uploaded","size":1}]}]' "$version" "$version" "$sha" > "$fixture/releases"
# Substitute only the unpublished release URLs. Use real Node acquisition, systemd and data directories.
sed '$d' install.sh > "$fixture/install"
cat >> "$fixture/install" <<'CHECK'
eval "$(declare -f download | sed '1s/download/real_download/')"
download() {
  case "$1" in
    https://api.github.com/*) cp "$fixture/releases" "$2" ;;
    https://github.com/*) cp "$fixture/package" "$2" ;;
    *) real_download "$@" ;;
  esac
}
main
CHECK
# No live credentials, public traffic or customer data are used.
printf '2\nchat.example.test\nfixture-password\nfixture-password\n' | bash "$fixture/install"
systemctl is-enabled -q automsg
pid=$(systemctl show -p MainPID --value automsg)
key=$(sha256sum /var/lib/automsg/live/vault.key)
printf 'y\n' | bash "$fixture/install"
[[ "$pid" == "$(systemctl show -p MainPID --value automsg)" ]]
cp "$fixture/releases" "$fixture/valid"
sed -i "s/$sha/$(printf '%064d' 0)/" "$fixture/releases"
if printf 'y\n' | bash "$fixture/install"; then exit 1; fi
[[ "$pid" == "$(systemctl show -p MainPID --value automsg)" ]]
mv "$fixture/valid" "$fixture/releases"
# Simulate a panel-only Node without npm. A newer inaccessible binary must be skipped.
panel=/www/server/nodejs
[[ ! -e "$panel" ]]
mkdir -p "$panel"/{v26.99.0,v26.1.0,v26.0.1}/bin
install -m 0700 /bin/false "$panel/v26.99.0/bin/node"
install -m 0755 /opt/automsg/runtime/bin/node "$panel/v26.1.0/bin/node"
ln -s "$panel/v26.1.0/bin/node" "$panel/v26.0.1/bin/node"
sed -i '/^  case "\$1" in$/a\    https://nodejs.org/*) exit 1 ;;' "$fixture/install"
# Mark this disposable fixture as older to exercise the upgrade path.
jq '.version="0.0.1"' /opt/automsg/package.json > "$fixture/old"
install -m 0644 "$fixture/old" /opt/automsg/package.json
sed 's/^  systemctl start automsg$/  false # simulated error at service start/' "$fixture/install" > "$fixture/fail"
if printf 'y\n' | bash "$fixture/fail"; then exit 1; fi
[[ $(jq -r .version /opt/automsg/package.json) == 0.0.1 ]]
systemctl is-active -q automsg
printf 'y\n' | bash "$fixture/install"
[[ $(jq -r .version /opt/automsg/package.json) == "$version" ]]
[[ $(readlink /opt/automsg/runtime/bin/node) == "$panel/v26.1.0/bin/node" ]]
[[ $(readlink "/proc/$(systemctl show -p MainPID --value automsg)/exe") == "$panel/v26.1.0/bin/node" ]]
echo 'Panel Node.js 26 reused by systemd without npm or a second download'
[[ "$key" == "$(sha256sum /var/lib/automsg/live/vault.key)" ]]
curl -fsS http://127.0.0.1:8765/api/auth | jq -e '.configured'
echo 'AutoMsg one-click install, systemd, idempotency, checksum, rollback and upgrade passed'
# Re-import only the synthetic admin fixture, after the service has fully stopped.
systemctl stop automsg
live=/var/lib/automsg/live
node_bin=/opt/automsg/runtime/bin/node
archive=$(cd /opt/automsg && "$node_bin" - "$live" <<'JS'
const fs=require('node:fs'),{keyVault,readConfig}=require('./src/vault.cjs');
const root=process.argv[2],vault=keyVault(fs.readFileSync(root+'/vault.key'));
const config=readConfig(JSON.parse(fs.readFileSync(root+'/data/settings.json')),vault);
require('./src/vps-migration.cjs').exportMigration(root+'/data',config,'test-transfer-password',()=>true,vault).then(s=>console.log(s.file));
JS
)
cp "$archive" "$fixture/transfer.amvps"
mv "$live" "$fixture/first-profile"
printf '1\n%s\nchat.example.test\ntest-transfer-password\nYES\n' "$fixture/transfer.amvps" | bash "$fixture/install"
[[ "$key" != "$(sha256sum "$live/vault.key")" ]]
curl -fsS -H 'Origin: http://127.0.0.1:8765' -H 'Content-Type: application/json' --data '{"password":"fixture-password"}' http://127.0.0.1:8765/api/login | jq -e '.ok'
echo 'AutoMsg encrypted migration and original administrator login passed'
