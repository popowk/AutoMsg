# AutoMsg 整机迁移到 Ubuntu 24.04 ARM64 VPS

采用单实例运行。VPS 承担消息接收、自动回复和存储，客服通过同一个 HTTPS 域名登录。桌面端保留一份停机回滚副本。只在可信的自有服务器恢复自己生成的迁移包。

## 1. 在原电脑上试导出

打开 AutoMsg 本机管理页，用管理员账号进入「系统设置 → 更新维护 → 整机迁移到 VPS」。默认勾选「保留 WhatsApp 内置扫码登录状态」。先在账号管理中停止全部扫码连接，切勿执行「退出登录」或从手机移除关联设备。再核对账号、用户、客户授权、来信、发出消息、未读、素材和缓存数量。用当前管理员密码确认，再设置一个独立的长随机迁移密码，至少 12 个字符。导出后页面会显示本机文件位置。迁移包和密码分开保管。

- 包含全部账号的消息数据库、客户资料、译文、人工发送人、回执、素材、快捷回复、规则、接口密钥、用户密码哈希、客户分配、已缓存附件、通知定位索引和用量记录。自动回复正文在来信表内，人工消息和设备发出的消息在发件表内。
- 不复制浏览器登录会话、旧链接自动分配权、本机网卡、历史备份目录和程序缓存。旧通知定位只对仍有权限且能到达原域名的用户有效。已过期且从未缓存的远端附件可能无法下载。
- 内置扫码账号的配对文件会单独加密，恢复时换用 VPS 新密钥。核对导出结果中的已保留登录数量，以及恢复报告的 paired 和 sessionRecords。旧格式或取消勾选的包不含登录状态，需要从原设备重新导出。迁移包和密码同时泄露可能导致账号被接管，请独立保管，切换后清理不再需要的传输副本。
- 导出采用 SQLite 快照。若快照期间有新消息写入，按提示重试。快照完成之后的变更不会自动同步。源端请为快照和迁移包留出空间，建议预留所示数据量的两倍以上。超过 64 MB 的历史可用整机迁移，单包压缩后应小于 60 GiB。
- 源端数据不变。新端将未完成的发送及通知任务标为中断，避免自动重放。核对结果中的 held 是需人工核查的任务数。

## 2. 一键安装或升级

在 Ubuntu 24.04 ARM64 宿主机上操作，需要 systemd 和可用的 HTTPS 域名。在宝塔终端使用 root 时运行以下命令。普通用户把末尾的 `bash` 改成 `sudo bash`。请先确认下载地址属于 AutoMsg 仓库。

```bash
curl -fsSL https://raw.githubusercontent.com/popowk/AutoMsg/main/install.sh | bash
```

- 从 Mac 迁移时，先按上节导出加密包，经 SSH 上传到 VPS 私有目录。选 1，输入包的绝对路径、宝塔站点域名和迁移密码。核对报告后，确认原电脑已完全退出再输入 YES。登录后在账号管理点「启动」。切换检查及回滚见第 4 节。
- 全新安装选 2，输入域名，设置至少 12 个字符的 admin 密码。输入时终端不回显密码。
- 已安装时重跑同一命令，确认后检查更新。脚本读取 GitHub 发布列表，选择版本号最高的 ARM64 包，包含预览版，并校验 SHA-256。优先复用宝塔 /www/server/nodejs 下的 Node.js 26，其次检查系统目录。安装器用 automsg 服务账号验证 ARM64、版本和 SQLite，无需 npm。两处都没有可用版本时才下载独立运行环境。请保留脚本显示的 Node.js 路径，避免服务重启时找不到运行环境。
- 程序位于 `/opt/automsg`，私有数据位于 `/var/lib/automsg/live`。升级前停服备份，失败时恢复原程序和服务配置，保留业务数据。备份路径会打印在终端。备份包含实例密钥及客户数据，请限制访问并保留充足空间。
- 安装成功后执行下方宝塔配置。已用一键安装时，跳过手动安装、初始化和手动恢复步骤。

### 手动安装（可选）

选用 Ubuntu 24.04 ARM64。下载与桌面端同版本的 `AutoMsg-Lite-版本号-linux-arm64.tar.gz`，上传到用户主目录并命名为 `automsg.tar.gz`。安装系统级 ARM64 Node.js 26，确保 /usr/local/bin/node 或 /usr/bin/node 可用。宝塔面板某个项目私有的 Node 环境可能无法供 systemd 使用。安装包已含生产依赖。只在首次安装时执行以下命令，已有程序目录时先参阅升级步骤。

```bash
sudo apt-get install -y unzip
sudo mkdir /opt/automsg &&
  sudo tar --no-same-owner -xzf "$HOME/automsg.tar.gz" -C /opt/automsg &&
  sudo bash /opt/automsg/deploy/install-ubuntu.sh
```

安装会自检运行环境、创建专用 automsg 用户和私有数据目录、注册服务。安装完成后暂不启动。程序位于 /opt/automsg，数据位于 /var/lib/automsg/live/data，实例密钥位于 /var/lib/automsg/live/vault.key。请对磁盘和备份加密，密钥与数据分开保存。

### 宝塔 Nginx 反向代理

1. 创建独立站点，域名解析到 VPS，部署证书并强制 HTTPS。站点根目录独立，勿指向程序或数据目录。
2. 一键安装完成后，可在站点 HTTPS 的 server 内加入 `include /opt/automsg/deploy/automsg-nginx.conf;`。也可以在该站点 HTTPS 的 server 内使用 [automsg-nginx.conf](automsg-nginx.conf) 中的 location 配置。已有根路径反代时直接替换该段，避免重复添加。保留原始 Host，覆盖转发协议。关闭代理缓存、静态资源缓存和响应缓冲，确保聊天事件及时到达。保存前检查配置语法。
3. 后端固定为 `http://127.0.0.1:8765`。仅从本机反代，禁止对外开放 8765。若宝塔 Nginx 位于独立容器，回环地址指向该容器，需要让反代和服务共享主机网络或在宿主机运行 Nginx。后续激活时填写与站点完全一致的 HTTPS 域名。
4. WAHA 网关需单独部署和配置对应会话。Cloud API 要核对回调地址和签名密钥。VLESS 在首次使用时下载并校验 ARM64 版 Xray，需允许访问 GitHub 发布资源。检查原先指向电脑本地的 HTTP、SOCKS5 和其他服务地址。

### 可选的全新安装

**迁移旧系统时跳过此段。** 仅当没有旧数据时才初始化空实例。先将示例域名换成实际域名，输入至少 12 个字符的 admin 密码。

```bash
cd /opt/automsg
sudo -v
read -r -s -p '设置管理员密码 ' pass
printf '%s' "$pass" | sudo -n -u automsg /usr/bin/env PATH=/usr/local/bin:/usr/bin:/bin node scripts/vps-restore.cjs init /var/lib/automsg/live https://chat.example.com
unset pass
sudo systemctl enable --now automsg
```

## 3. 离线试恢复

通过 SSH 加密传输迁移包，再用下列命令将文件交给服务用户。用 Bash 执行，不要把密码放进命令行或环境变量。目标 trial 目录必须尚不存在。恢复会先验证密码与文件完整性，再创建新的本机密钥、重新加密配置、核对数据库与数量。试恢复不会启动业务。

```bash
cd /opt/automsg
sudo install -m 0600 -o automsg -g automsg "$HOME/transfer.amvps" /var/lib/automsg/transfer.amvps
restore_automsg_snapshot() {
  local pass
  sudo -v || return 1
  read -r -s -p '迁移密码 ' pass || return 1
  printf '\n'
  printf '%s' "$pass" | sudo -n -u automsg /usr/bin/env PATH=/usr/local/bin:/usr/bin:/bin node scripts/vps-restore.cjs restore /var/lib/automsg/transfer.amvps "/var/lib/automsg/$1"
}
restore_automsg_snapshot trial
```

将结果与桌面端导出的统计逐项对照。有差异先排查，试恢复目录不要用于正式切换。

## 4. 正式切换和回滚

1. 选业务低峰，停止人工发送。停掉旧端扫码连接，暂缓网关和 Cloud API 回调并确认上游能保留或重试来信。等队列排空，保持桌面后台打开，再做最后一次导出。不要对 WhatsApp 账号执行退出登录或删除。导出完成后完全退出旧端并关闭开机自启。
2. 上传最后的迁移包，重新执行上面的 install 命令更新 transfer.amvps。在同一个 Bash 中执行 restore_automsg_snapshot live，核对数量。确认旧端已经停止，替换下方域名后启用。域名只填 HTTPS 来源，可带端口，不带路径。
3. 启动后重新登录，检查客户权限、未读、最近一条记录和附件。在账号管理中点击「启动」恢复内置扫码账号。若 WhatsApp 要求重新验证或原配对已撤销，再扫码。检查代理、回调、Webhook 链接正常。使用自有测试号确认只回复一次后再恢复接待。

```bash
cd /opt/automsg
sudo -u automsg /usr/bin/env PATH=/usr/local/bin:/usr/bin:/bin node scripts/vps-restore.cjs activate /var/lib/automsg/live https://chat.example.com --source-stopped
sudo systemctl enable --now automsg
sudo systemctl status automsg
```

若尚未接收新消息即可回滚，先停 VPS 服务，再恢复旧端与原回调。若 VPS 已收到新消息，先保存新端的数据和未处理任务，核对切换期间的增量再决定回滚。避免两端同时运行。Linux 进程退出后实例锁自动释放。已启用的账号会随服务重启恢复。不要用已过期的配对快照覆盖更新后的会话。

## 5. 日常维护

通过 `sudo journalctl -u automsg -n 80 --no-pager` 检查启动情况。用 `curl -fsS https://chat.example.com/api/auth` 核对 configured 为 true，canSetup 为 false。登录后检查账号列表、附件和实时来信，并用测试客户核对通知链接。任何时候都只运行一个写入实例。

兼容的热更新由服务处理。完整升级前停服，备份 live 目录并保留旧版程序目录。将新包解压至空的 /opt/automsg，重新执行安装脚本，启动服务并检查版本。完整升级沿用 live，无需再次导入或初始化。备份恢复后不要让新旧实例同时连接。
