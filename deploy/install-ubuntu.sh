#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
. /etc/os-release
[[ "$ID" == ubuntu && "$VERSION_ID" == 24.04 && $(uname -m) == aarch64 ]] || { echo '需要 Ubuntu 24.04 ARM64' >&2; exit 1; }
if [[ ${1:-} != --check ]]; then
  [[ $# == 0 && $EUID == 0 && $PWD == /opt/automsg ]] || { echo '请在 /opt/automsg 下以 root 执行安装脚本' >&2; exit 1; }
  export PATH=/usr/local/bin:/usr/bin:/bin
fi
[[ -x /usr/bin/unzip ]] || { echo '请先安装 unzip' >&2; exit 1; }
node -e "require('./scripts/lite-host.cjs').requireNode26(); if(process.arch!=='arm64')process.exit(1)"
test -f src/lite-hot-abi.json
node scripts/lite-host.cjs --self-test
[[ ${1:-} != --check ]] || exit 0
if ! id automsg >/dev/null 2>&1; then
  /usr/sbin/useradd --system --user-group --home-dir /var/lib/automsg --shell /usr/sbin/nologin automsg
fi
[[ $(id -u automsg) != 0 && $(id -gn automsg) == automsg && ! -L /var/lib/automsg ]] || exit 1
install -d -m 0700 -o automsg -g automsg /var/lib/automsg
/usr/sbin/runuser -u automsg -- /usr/bin/env PATH=/usr/local/bin:/usr/bin:/bin node scripts/lite-host.cjs --self-test
install -m 0644 deploy/automsg.service /etc/systemd/system/automsg.service
systemctl daemon-reload
echo '已安装服务。请先完成离线恢复和启用，或初始化空实例，再启动 automsg。'
