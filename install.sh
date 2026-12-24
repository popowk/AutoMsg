#!/usr/bin/env bash
# AutoMsg on a dedicated Ubuntu 24.04 ARM64 host. All prompts read from the terminal.
set -Eeuo pipefail
set +x
export PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
unset NODE_OPTIONS NODE_PATH
umask 077

app=/opt/automsg
data=/var/lib/automsg
live=$data/live
unit=/etc/systemd/system/automsg.service
repo=popowk/AutoMsg
work= backup= pending= origin= archive= mode= version=
swapping=0
old_active=0
old_enabled=0
had_app=0
die() { echo "AutoMsg 安装失败。$*" >&2; exit 1; }
download() {
  curl -q -fsSL --proto '=https' --proto-redir '=https' --connect-timeout 12 --max-time 300 --retry 3 -o "$2" "$1"
}
verify_file() {
  [[ "$2" =~ ^[0-9a-f]{64}$ ]] || die '缺少可信的 SHA-256 校验值'
  [[ $(sha256sum "$1" | cut -d' ' -f1) == "$2" ]] || die '文件校验失败，已停止安装'
}
install_missing() {
  local name packages=()
  for name in "$@"; do
    if ! dpkg-query -W -f='${Status}' "$name" 2>/dev/null | grep -qx 'install ok installed'; then packages+=("$name"); fi
  done
  if ((${#packages[@]})); then
    apt-get -qq update
    DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends "${packages[@]}"
  fi
}
as_service() {
  /usr/sbin/runuser -u automsg -- /usr/bin/env -i HOME="$data" PATH="$1/runtime/bin:/usr/bin:/bin" "$1/runtime/bin/node" "${@:2}"
}
cleanup() {
  local result=$?
  trap - EXIT
  set +e
  if ((swapping)); then
    echo '启动未通过，正在恢复原程序和服务配置。业务数据保留。' >&2
    systemctl stop automsg 2>/dev/null
    if ((!old_enabled)); then systemctl disable automsg 2>/dev/null; fi
    if [[ -e "$backup/app" ]]; then
      if [[ -e "$app" ]]; then mv -T "$app" "$backup/failed"; fi
      mv -T "$backup/app" "$app"
    elif ((!had_app)) && [[ -e "$app" ]]; then
      mv -T "$app" "$backup/failed"
    fi
    if [[ -e "$backup/unit" ]]; then
      install -m 0644 "$backup/unit" "$unit"
    else
      rm -f "$unit"
    fi
    systemctl daemon-reload
    if ((old_enabled)); then systemctl enable automsg; fi
    if ((old_active)); then systemctl start automsg; fi
    echo "请检查 journalctl -u automsg -n 50 及 $backup" >&2
  fi
  if [[ -n "$pending" && -d "$pending" ]]; then echo "尚未启用的恢复目录保留在 $pending" >&2; fi
  if [[ -n "$work" ]]; then rm -rf -- "$work"; fi
  exit "$result"
}
platform() {
  . /etc/os-release
  [[ "$ID" == ubuntu && "$VERSION_ID" == 24.04 && $(uname -m) == aarch64 && $(dpkg --print-architecture) == arm64 ]] || die '需要 Ubuntu 24.04 ARM64'
  [[ -d /run/systemd/system ]] || die '需要 systemd，请直接在 VPS 宿主机运行'
}
choose_mode() {
  local answer domain
  if [[ -e "$live" || -L "$live" ]]; then
    [[ ! -L "$live" && -f "$live/data/.automsg-lite-v1" && -f "$live/data/settings.json" && -f "$live/vault.key" ]] || die "已有未完成或异常实例，请检查 $live，禁止覆盖"
    mode=upgrade
    echo '发现现有实例，将保留配置、聊天、扫码状态及原域名。'
    read -r -p '继续检查升级并在更新前备份数据？[y/N] ' answer
    [[ "$answer" == y || "$answer" == Y ]] || exit 0
    return
  fi
  echo '1. 从 Mac 的 .amvps 迁移包恢复'
  echo '2. 新建空实例'
  read -r -p '请选择 1 或 2 ' answer
  case "$answer" in
    1) mode=restore
       read -r -p '迁移包在 VPS 上的绝对路径 ' archive
       [[ "$archive" == /*.amvps && -f "$archive" && ! -L "$archive" ]] || die '找不到迁移包'
       ;;
    2) mode=init ;;
    *) die '没有选择安装方式' ;;
  esac
  read -r -p '请输入宝塔站点域名，例如 chat.example.com ' domain
  domain=${domain,,}; domain=${domain#https://}; domain=${domain%/}; domain=${domain%:443}
  [[ "$domain" =~ ^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]([a-z0-9-]*[a-z0-9])?(:[1-9][0-9]{0,4})?$ ]] || die '需要 HTTPS 域名，不能带路径'
  if [[ "$domain" == *:* ]] && ((${domain##*:}>65535)); then die '域名端口无效'; fi
  origin="https://$domain"
}
prepare_node() {
  local node_bin file hash
  mkdir -p "$work/runtime/bin"
  for node_bin in /usr/local/bin/node /usr/bin/node; do
    if [[ -x "$node_bin" && -x "${node_bin%/*}/npm" ]] && "$node_bin" -e "require('node:sqlite');if(process.arch!=='arm64'||!process.version.startsWith('v26.'))process.exit(1)" >/dev/null 2>&1; then
      ln -s "$node_bin" "$work/runtime/bin/node"
      return
    fi
  done
  echo '正在安装 AutoMsg 专用 Node.js 26，保留系统原有 Node.js。'
  download https://nodejs.org/dist/latest-v26.x/SHASUMS256.txt "$work/sums"
  read -r hash file < <(awk '$2 ~ /^node-v26\.[0-9]+\.[0-9]+-linux-arm64\.tar\.xz$/ {print $1, $2; exit}' "$work/sums") || die '无法识别 Node.js 官方校验清单'
  local v=${file#node-}
  download "https://nodejs.org/dist/${v%-linux-arm64.tar.xz}/$file" "$work/node.tar.xz"
  verify_file "$work/node.tar.xz" "$hash"
  tar -xJf "$work/node.tar.xz" --no-same-owner --strip-components=1 -C "$work/runtime"
}
select_release() {
  jq -er '[.[] | select(.draft==false) | .tag_name as $t |
    select($t|test("^v[0-9]+[.][0-9]+[.][0-9]+(-preview)?$")) |
    ($t|ltrimstr("v")|rtrimstr("-preview")) as $v |
    .assets[] | select(.name==("AutoMsg-Lite-"+$v+"-linux-arm64.tar.gz") and .state=="uploaded" and .size>0) |
    {v:$v,t:$t,sha:.digest,key:($v|split(".")|map(tonumber))}]
    | sort_by(.key) | last | if . == null then "none" else [.v,.t,(.sha // "missing")] | @tsv end' "$1"
}
prepare_app() {
  local release tag digest
  download "https://api.github.com/repos/$repo/releases?per_page=50" "$work/releases.json"
  release=$(select_release "$work/releases.json")
  mkdir "$work/app"
  if [[ "$release" == none ]]; then
    # Bootstrap the first ARM build only while the combined release is pending.
    local commit=5ec3f0e181d96001ec084b457c0d3c72ffd77c37
    if [[ "$mode" == upgrade ]] && systemctl is-active -q automsg && health; then
      echo '本机实例正常，暂无更新的 ARM64 发布包。'
      exit 0
    fi
    echo '首个 ARM64 包尚未发布，将使用已验证的固定版本源码安装。'
    install_missing git
    git init -q "$work/source"
    git -C "$work/source" fetch -q --depth=1 "https://github.com/$repo.git" "$commit"
    git -C "$work/source" checkout -q --detach "$commit"
    [[ $(git -C "$work/source" rev-parse HEAD) == "$commit" ]] || die '源码版本不符'
    version=0.1.765
    (
      cd "$work/source"
      export PATH="$work/runtime/bin:$PATH"
      GITHUB_RUN_NUMBER=765 node scripts/build-version.cjs
      node scripts/hot-package.cjs prepare lite
      node scripts/lite-dependencies.cjs "$work/app"
      cp -R src deploy README.md LICENSE "$work/app/"
      mkdir "$work/app/scripts"
      cp scripts/{lite-host,vps-restore}.cjs "$work/app/scripts/"
      (cd "$work/app" && npm ci --omit=dev --no-fund --no-audit --ignore-scripts)
      node scripts/trim-lite.cjs "$work/app"
    )
  else
    read -r version tag digest <<<"$release"
    echo "安装 GitHub 发布版本 $tag"
    [[ "$digest" == sha256:* ]] || die '发布包缺少 SHA-256 摘要'
    download "https://github.com/$repo/releases/download/$tag/AutoMsg-Lite-$version-linux-arm64.tar.gz" "$work/app.tar.gz"
    verify_file "$work/app.tar.gz" "${digest#sha256:}"
    tar -xzf "$work/app.tar.gz" --no-same-owner -C "$work/app"
  fi
  mv -T "$work/runtime" "$work/app/runtime"
  chmod -R a+rX,go-w "$work/app"
  [[ $(jq -er '.version' "$work/app/package.json") == "$version" ]] || die '安装包版本不一致'
  [[ -s "$work/app/src/lite-hot-abi.json" && -s "$work/app/deploy/automsg.service" ]] || die '安装包不完整'
}
provision() {
  if ! id automsg >/dev/null 2>&1; then
    useradd --system --user-group --home-dir "$data" --shell /usr/sbin/nologin automsg
  fi
  [[ $(id -u automsg) != 0 && $(id -gn automsg) == automsg && $(getent passwd automsg | cut -d: -f6) == "$data" ]] || die '检测到同名非专用用户'
  install -d -m 0700 -o automsg -g automsg "$data"
  chmod 0711 "$work"
  as_service "$work/app" "$work/app/scripts/lite-host.cjs" --self-test
}
prepare_data() {
  [[ "$mode" != upgrade ]] || return 0
  local secret confirm cli="$work/app/scripts/vps-restore.cjs"
  read -rs -p '请输入迁移密码或新管理员密码 ' secret; echo
  if [[ "$mode" == init ]]; then
    read -rs -p '再次输入新管理员密码 ' confirm; echo
    [[ "$secret" == "$confirm" ]] || die '两次密码不一致'
    printf '%s' "$secret" | as_service "$work/app" "$cli" init "$live" "$origin"
  else
    pending=$(runuser -u automsg -- mktemp -d "$data"/transfer.XXXXXXXX)
    runuser -u automsg -- /bin/bash -c 'umask 077; set -C; cat > "$1"' _ "$pending/source.amvps" <"$archive"
    printf '%s' "$secret" | as_service "$work/app" "$cli" restore "$pending/source.amvps" "$pending/restored"
    as_service "$work/app" -e "require('node:fs').unlinkSync(process.argv[1])" "$pending/source.amvps"
    unset secret
    read -r -p '核对以上数量。确认原电脑已完全退出并在此启用？输入 YES ' confirm
    [[ "$confirm" == YES ]] || die '未切换。旧端保持原状，恢复副本未启动'
    as_service "$work/app" "$cli" activate "$pending/restored" "$origin" --source-stopped
    runuser -u automsg -- mv -Tn "$pending/restored" "$live"
    [[ ! -e "$pending/restored" ]] || die '目标目录已存在，未覆盖'
    runuser -u automsg -- rmdir "$pending"; pending=
  fi
  unset secret confirm
}
health() {
  curl -q -fsS --noproxy '*' --max-time 3 http://127.0.0.1:8765/api/auth 2>/dev/null | jq -e '.configured==true' >/dev/null
}
switch_app() {
  local old i
  if [[ -e "$app" ]]; then
    had_app=1
    old=$(jq -er '.version' "$app/package.json")
    [[ "$old" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || die '现有版本无法识别'
    if [[ $(printf '%s\n' "$old" "$version" | sort -V | tail -1) != "$version" ]]; then die '不自动降级'; fi
    if [[ "$old" == "$version" && "$mode" == upgrade ]] && systemctl is-active -q automsg && health; then
      echo "当前已是 $version，无需重启"; return
    fi
  fi
  sed -e 's|^ExecStart=/usr/bin/env node |ExecStart=/opt/automsg/runtime/bin/node |' \
      -e 's|^Environment=PATH=|Environment=PATH=/opt/automsg/runtime/bin:|' "$work/app/deploy/automsg.service" >"$work/unit"
  grep -q '^ExecStart=/opt/automsg/runtime/bin/node .*--port 8765 --managed --vps$' "$work/unit" || die '不兼容的服务配置'
  if systemctl is-active -q automsg; then old_active=1; fi
  if systemctl is-enabled -q automsg 2>/dev/null; then old_enabled=1; fi
  backup=$(mktemp -d /opt/automsg-backup.XXXXXXXX)
  if [[ -f "$unit" ]]; then cp -p "$unit" "$backup/unit"; fi
  swapping=1
  if ((old_active)); then systemctl stop automsg; fi
  if [[ "$mode" == upgrade ]]; then
    echo "正在创建停机备份 $backup/live"
    cp -a --reflink=auto "$live" "$backup/live"
  fi
  if [[ -d "$app" ]]; then mv -T "$app" "$backup/app"; fi
  mv -T "$work/app" "$app"
  install -m 0644 "$work/unit" "$unit"
  systemctl daemon-reload
  systemctl start automsg
  for i in {1..45}; do
    if systemctl is-active -q automsg && health; then
      systemctl enable automsg
      swapping=0
      if [[ -d "$backup/app" || -d "$backup/live" ]]; then echo "备份保存在 $backup，请妥善保护"; else rmdir "$backup" 2>/dev/null || true; fi
      return 0
    fi
    sleep 1
  done
  die '健康检查失败'
}
main() {
  [[ $# == 0 ]] || die '无需参数，请按提示操作'
  [[ $EUID == 0 ]] || die '请使用 root 或 sudo bash 执行'
  platform
  cd /
  local path
  exec 9>/run/automsg-install.lock
  flock -n 9 || die '另一个安装任务正在运行'
  for path in "$app" "$data" "$unit"; do [[ ! -L "$path" ]] || die "请先检查符号链接 $path"; done
  if [[ -e "$app" ]]; then
    [[ -f "$app/scripts/lite-host.cjs" && -f "$app/package.json" && -f "$app/deploy/automsg.service" ]] || die "已有其他目录 $app，不会覆盖"
  fi
  if [[ ! -e "$unit" ]] && systemctl cat automsg >/dev/null 2>&1; then die '系统已存在其他同名服务'; fi
  if [[ -e "$unit" ]]; then grep -qx 'WorkingDirectory=/opt/automsg' "$unit" || die '已有其他同名 systemd 服务'; fi
  if [[ ! -e "$live" && -d "$data" ]] && find "$data" -mindepth 1 -maxdepth 1 ! -name 'transfer.*' -print -quit | grep -q .; then
    die "发现未知数据，请先检查 $data，未改动"
  fi
  choose_mode
  work=$(mktemp -d /opt/.automsg-install.XXXXXXXX)
  trap cleanup EXIT
  trap 'exit 130' INT TERM HUP
  install_missing ca-certificates curl jq unzip xz-utils
  prepare_node
  prepare_app
  if ! systemctl is-active -q automsg; then
    "$work/app/runtime/bin/node" -e "require('node:net').createServer().listen(8765,'127.0.0.1',function(){this.close()})" || die '本机 8765 端口被占用'
  fi
  provision
  prepare_data
  switch_app
  echo "AutoMsg $version 已就绪，后端 http://127.0.0.1:8765"
  echo '宝塔 HTTPS 站点的 server 内可添加以下一行，请避免与已有根路径反代重复。'
  echo 'include /opt/automsg/deploy/automsg-nginx.conf;'
  if [[ -n "$origin" ]]; then echo "访问 $origin"; fi
  if [[ "$mode" == restore ]]; then echo '用原管理员登录，在账号管理点击启动以恢复扫码连接。'; fi
}
main "$@" </dev/tty
