# AutoMsg 整机迁移到 Linux VPS

采用单实例运行。VPS 承担消息接收、自动回复和存储，客服通过同一个 HTTPS 域名登录。桌面端保留一份停机回滚副本。只在可信的自有服务器恢复自己生成的迁移包。

## 1. 在原电脑上试导出

打开 AutoMsg 本机管理页，用管理员账号进入「系统设置 → 更新维护 → 整机迁移到 VPS」。先核对账号、用户、客户授权、来信、发出消息、未读、素材和缓存数量。用当前管理员密码确认，再设置一个独立的长随机迁移密码，至少 12 个字符。导出后页面会显示本机文件位置。迁移包和密码分开保管。

- 包含全部账号的消息数据库、客户资料、译文、人工发送人、回执、素材、快捷回复、规则、接口密钥、用户密码哈希、客户分配、已缓存附件、通知定位索引和用量记录。自动回复正文在来信表内，人工消息和设备发出的消息在发件表内。
- 不复制浏览器登录会话、旧链接自动分配权、WhatsApp 设备配对密钥、本机网卡、历史备份目录和程序缓存。旧通知定位只对仍有权限且能到达原域名的用户有效。已过期且从未缓存的远端附件可能无法下载。
- 导出采用 SQLite 快照。若快照期间有新消息写入，按提示重试。快照完成之后的变更不会自动同步。源端请为快照和迁移包留出空间，建议预留所示数据量的两倍以上。超过 64 MB 的历史可用整机迁移，单包压缩后应小于 60 GiB。
- 源端数据不变。新端将未完成的发送及通知任务标为中断，避免自动重放。核对结果中的 held 是需人工核查的任务数。

## 2. 准备 VPS

以下示例使用 systemd、Node.js 26、独立的 automsg 系统用户。代码放在 /opt/automsg，使用与桌面端相同提交的完整仓库。先在部署账户下执行 npm ci --omit=dev，生产服务只需读取代码。确保服务的 PATH 可以找到 Node.js 26。

由管理员创建独立用户和私有数据目录。已有同名用户时复用并检查目录所有权。

```bash
sudo useradd --system --user-group --home-dir /var/lib/automsg --shell /usr/sbin/nologin automsg
sudo install -d -m 0700 -o automsg -g automsg /var/lib/automsg
cd /opt/automsg
sudo -u automsg /usr/bin/env PATH=/usr/local/bin:/usr/bin:/bin node --version
sudo install -m 0644 deploy/automsg.service /etc/systemd/system/automsg.service
sudo systemctl daemon-reload
```

在专用 HTTPS 站点内引入同目录下的 automsg-nginx.conf，配置证书并校验 Nginx。代理必须覆盖协议头并保留原始 Host。服务只监听 127.0.0.1 的 8765 端口。只对外提供 HTTPS 入口，勿开放后端端口。管理账号请先换用强密码。数据库、缓存和 vault.key 需按敏感数据保护，建议启用磁盘加密，并把密钥与数据分开备份。

- 扫码账号迁移后需重新扫码，原有客户和消息保留。
- WAHA 网关使用本机回环地址，需要在 VPS 单独部署和配置对应会话。Cloud API 要核对回调地址和签名密钥。
- 当前内置 Xray 只支持桌面平台。使用 VLESS 的账号需先切换到可用的 HTTP 或 SOCKS5 代理，并检查其他指向原电脑的地址。
- Linux 端使用仓库版本部署。升级前保留回滚副本，停止服务，更新代码和依赖再启动。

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
3. 启动后重新登录，检查客户权限、未读、最近一条记录和附件。重新配对扫码账号，确认代理、回调、Webhook 链接正常。使用自有测试号确认只回复一次后再恢复接待。

```bash
cd /opt/automsg
sudo -u automsg /usr/bin/env PATH=/usr/local/bin:/usr/bin:/bin node scripts/vps-restore.cjs activate /var/lib/automsg/live https://chat.example.com --source-stopped
sudo systemctl enable --now automsg
sudo systemctl status automsg
```

若尚未接收新消息即可回滚，先停 VPS 服务，再恢复旧端与原回调。若 VPS 已收到新消息，先保存新端的数据和未处理任务，核对切换期间的增量再决定回滚。避免两端同时运行。发生异常关机且提示目录已锁定时，先确认没有其他 AutoMsg 进程持有该目录，再处理残留的 .running 锁。
