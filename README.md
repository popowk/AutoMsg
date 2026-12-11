# AutoMsg

本地 WhatsApp 自动接待工具，无需 AI。支持托盘常驻、局域网密码管理、多账号独立代理、客户管理及免签名业务热更新。

## 安装

从 [Releases](https://github.com/popowk/AutoMsg/releases) 下载：
- macOS：Apple Silicon（M 系列），`AutoMsg-版本-mac-arm64.dmg`。不再构建 Intel 或 Universal 版。
- Windows：x64，`AutoMsg-版本-win-x64.exe`。
- `hot.json` 为程序自动更新使用，不需手动下载。

启动后在托盘打开管理页（默认 http://127.0.0.1:8765）。首次在本机设置非空访问密码。局域网 HTTP 未加密，仅用于可信网络，不应暴露后台到公网。

## 接入及代理

- **内置扫码**：Baileys，无需 Docker。保存账号、启动会话并扫码。支持单聊和媒体，非官方接入有账号限制和协议变化风险。
- **官方 Cloud API**：配置 Phone Number ID、Access Token、App Secret、Verify Token；公网 HTTPS 反代只开放 `/webhook/whatsapp`，订阅 messages。
- **WAHA**：可选本机 Docker 网关；下载 compose.json 后运行 `docker compose -f compose.json up -d`，仅绑定本机 API，HMAC 验证回调。外部网关的代理需自行配置。
- 内置及官方账号支持独立 HTTP/HTTPS、SOCKS5 代理、复用代理库、出口 IP/地区/耗时检测；配置失败不自动退回系统网络。修改内置代理前停止会话。软件不提供代理节点，检测请求不等同于全部 WhatsApp 流量验证。
- 配置和扫码凭据使用系统安全存储加密。

## 接待

按意向配置关键词、排除词、优先级、欢迎及默认规则；支持时区、工作日、跨午夜时段、多轮问答、条件跳转、素材附件和转人工。话术变量：{{name}}、{{phone}}、{{field:字段名}}。仅处理主动来信的客户，默认关闭自动回复；24 小时窗口、消息去重、退订及发送结果未知时不重试。规则修改后需保存。

客户工作台支持实时更新、未读、快捷话术、标签、跟进人、备注、统计、JSON 导出及素材预览。可选桌面及飞书/JSON Webhook 通知；Webhook 会传输客户消息内容。异常日志默认清理 7 天前记录，不删除聊天。素材 JPG/PNG 5 MB、MP4/PDF 16 MB，每账号 512 MB。

## 数据及备份

每账号独立 SQLite 数据库；本地快照最多 10 份，归档后合并恢复，不覆盖已有记录、不重发历史消息。跨设备 .amsg 加密备份（AES-256-GCM + scrypt，64 MB / 10 万行），导入至对应空白归档账号，规则默认停用、客户保持暂停；不迁移登录凭据和旧远端附件链接。永久删除仅限归档账号，需密码及 DELETE 确认，不删除远端聊天。

## 开发、构建及更新

Node.js 24。运行 `npm install`、`npm test`、`npm start`。Mac 本地构建 `npm run build -- --mac dmg --arm64`，Windows `npm run build -- --win --x64`。

GitHub Actions 自动测试、合并仓库内 automsg/* 分支、发布并清理历史包。PR 双端测试；main 完整打包并执行安装包程序自检。未签名测试版仅发布 DMG、EXE 和热更新包；签名正式版额外生成 Mac ZIP 和系统更新元数据。保留最新 4 个正式版和 2 个测试版及当前/latest，旧 Universal 包按同一保留策略淘汰；工作流附件保留 7 天。不会删除未知标签或未合并分支。

业务更新启动时和每 15 分钟检查，下载 GitHub 附件并校验 SHA-256、版本及 ABI，空闲重启；启动失败回退。无需独立签名密钥。SHA-256 不验证发布者身份，请保护 GitHub 权限。可选 HTTPS 下载代理，GitHub API 仍直连。内核、依赖或启动器变化需完整安装包更新；系统签名机制保留。

正式签名 Secrets：MAC_CSC_LINK、MAC_CSC_KEY_PASSWORD、APPLE_ID、APPLE_APP_SPECIFIC_PASSWORD、APPLE_TEAM_ID、WIN_CSC_LINK、WIN_CSC_KEY_PASSWORD。可选 AUTOMSG_RELEASE_TOKEN（本仓库 Contents、Pull requests、Actions 写权限）；不要提交凭据。

真实 WhatsApp 收发、独立代理全链路和双端跨版本更新仍需实际验收。

性能：规则按账号配置版本编译并复用，SQL 预编译语句按连接限量缓存；待处理、未读、冷却和统计查询建立索引。工作台使用合并接口，内容不变时跳过列表和会话重绘。旧接口保留。运行 `npm run benchmark` 查看规则和 SQL 的局部基准，不代表实际 WhatsApp 网络延迟。

接待并发：每账号最多三个不同客户同时发送，同一客户按收到的时间及 ID 顺序处理，发送结果未知不自动重发。人工发送中不能恢复自动接待；退订及暂停仍优先保护。后台标签页隐藏时减少刷新，重新可见时刷新；清理任务不创建空账号数据库，并释放空闲归档账号连接。

账号切换：一次读取规则、素材、快捷话术、代理及备份配置，不再串行请求各接口；旧接口继续保留。按当前页加载消息和统计，账号切换期间禁用旧页面操作。消息状态计数及未读统计按数据库写入版本缓存，写入后重新计算；离线已有历史的扫码账号仍计入未读。

数据库维护：公共事务处理及字段检查复用；跨设备备份按字段组合复用预编译写入语句，格式不变。总览订阅所有账号的无正文更新事件，客户消息仍只刷新当前账号。

后台空闲优化：总览合并统计请求并跳过无变化重绘；页面轮询由三个常驻定时器改为按可见面板调度，实时连接正常时不启用消息补偿轮询。扫码断线时等待在途操作结束再重新连接，忽略旧连接事件，连接恢复只触发一次消息队列恢复。
