# AutoMsg

本地 WhatsApp 自动接待工具，无需 AI。支持原生托盘常驻、本机密码管理、多账号独立代理、客户管理及免签名业务热更新。

## 安装

从 [Releases](https://github.com/popowk/AutoMsg/releases) 下载：
- macOS：Apple Silicon（M 系列），`AutoMsg-Lite-版本-mac-arm64.zip`，解压后将 AutoMsg Lite.app 移入应用程序目录。
- Windows：x64，`AutoMsg-Lite-版本-win-x64.zip`，完整解压后运行 AutoMsgLite.exe。
- 仅维护原生 Lite，内置 Node.js，无 Electron、Chromium、Intel Mac 或 Universal 版。`hot.json` 由程序自动使用。
- Mac 未公证测试版可能被 Gatekeeper 拒绝；优先使用公证版。不关闭系统级 Gatekeeper。可用 `codesign --verify --deep --strict --verbose=4 "/Applications/AutoMsg Lite.app"` 核查完整性，签名损坏则重新下载，不执行来源不明的文件。

启动后从托盘打开动态本机端口管理页。首次设置非空访问密码；原生客户端默认仅监听 127.0.0.1。可在本机管理页的系统设置中开启局域网访问并选择一个私有 IPv4 网卡；所选网卡监听 8765 端口，原本的本机管理页保持可用。网卡断开或地址不明确时停止局域网访问，单一新地址恢复后自动重新监听。局域网仍需密码，仅允许本机修改监听设置，HTTP 未加密，不应映射至公网。

## 接入及代理

- **内置扫码**：Baileys，无需 Docker。保存账号、启动会话并扫码。支持单聊和媒体，非官方接入有账号限制和协议变化风险。
- **官方 Cloud API**：配置 Phone Number ID、Access Token、App Secret、Verify Token；公网 HTTPS 反代只开放 `/webhook/whatsapp`，订阅 messages。
- **WAHA**：可选本机 Docker 网关；下载 compose.json 后运行 `docker compose -f compose.json up -d`，仅绑定本机 API，HMAC 验证回调。外部网关的代理需自行配置。
- 内置及官方账号支持独立 HTTP/HTTPS、SOCKS5、VLESS 代理、复用代理库、出口 IP/地区/耗时检测；配置失败不自动退回系统网络。修改内置代理前停止会话。软件不提供代理节点，检测请求不等同于全部 WhatsApp 流量验证。
- 配置和扫码凭据使用系统安全存储加密。

## 接待

按意向配置关键词、排除词、优先级、欢迎及默认规则；支持时区、工作日、跨午夜时段、多轮问答、条件跳转、素材附件和转人工。话术变量：{{name}}、{{phone}}、{{field:字段名}}。仅处理主动来信的客户，默认关闭自动回复；24 小时窗口、消息去重、退订及发送结果未知时不重试。规则修改后需保存。

客户工作台支持实时更新、未读、快捷话术、标签、跟进人、备注、统计、JSON 导出及素材预览。消息通知优先使用钉钉群机器人 Webhook，兼容既有飞书/JSON Webhook。Webhook 会传输客户姓名、号码及消息内容。异常日志默认清理 7 天前记录，不删除聊天。素材 JPG/PNG 5 MB、MP4/PDF 16 MB，每账号 512 MB。

## 数据及备份

每账号独立 SQLite 数据库；本地快照最多 10 份，归档后合并恢复，不覆盖已有记录、不重发历史消息。跨设备 .amsg 加密备份（AES-256-GCM + scrypt，64 MB / 10 万行），导入至对应空白归档账号，规则默认停用、客户保持暂停；不迁移登录凭据和旧远端附件链接。账号管理可直接删除账号，无需先归档；需访问密码及勾选永久删除确认。只检查目标账号是否忙碌，停止本地扫码会话并清理本机数据，不删除远端 WhatsApp 账号或聊天；外部 WAHA 会话需自行停止。

## 开发、构建及更新

开发使用 Node.js 24。运行 `npm install`、`npm test`；Mac 构建 `npm run build:mac`，Windows 构建 `npm run build:win`。

GitHub Actions 仅构建原生 Mac ARM64 ZIP、Windows x64 ZIP 和 Lite 专用业务热更新包；PR 双端测试及解压后程序自检，main 自动发布。Mac 先签署嵌套 Mach-O 再签整个应用，校验最终 ZIP 解压后的签名与启动；配置 Developer ID 与公证凭据后执行 Apple 公证、stapler 和 Gatekeeper 检查。两端正式签名及 Mac 公证均通过才发布正式版，否则仅发布测试版。保留最新 4 个正式版和 2 个测试版及当前/latest，兼容旧包清理策略。不会删除未知标签或未合并分支。

业务更新启动时和每 15 分钟检查，下载 GitHub 附件并校验 SHA-256、版本及 ABI，下载后等待用户确认；确认后停止接收新的管理请求，等待正在执行的业务完成并重启；启动失败回退。无需独立签名密钥。SHA-256 不验证发布者身份，请保护 GitHub 权限。可选 HTTPS 下载代理，GitHub API 仍直连。内核、依赖或启动器变化需完整安装包更新；系统签名机制保留。

正式签名 Secrets（CSC_LINK 为 Base64 编码的 P12/PFX 文件）：MAC_CSC_LINK、MAC_CSC_KEY_PASSWORD、APPLE_ID、APPLE_APP_SPECIFIC_PASSWORD、APPLE_TEAM_ID、WIN_CSC_LINK、WIN_CSC_KEY_PASSWORD。可选 AUTOMSG_RELEASE_TOKEN（本仓库 Contents、Pull requests、Actions 写权限）；不要提交凭据。

真实 WhatsApp 收发、独立代理全链路和双端跨版本更新仍需实际验收。

性能：规则按账号配置版本编译并复用，SQL 预编译语句按连接限量缓存；待处理、未读、冷却和统计查询建立索引。工作台使用合并接口，内容不变时跳过列表和会话重绘。旧接口保留。运行 `npm run benchmark` 查看规则和 SQL 的局部基准，不代表实际 WhatsApp 网络延迟。

接待并发：每账号最多三个不同客户同时发送，同一客户按消息时间、同时间按本地入库顺序处理（与会话显示一致），发送结果未知不自动重发。人工发送中不能恢复自动接待；退订及暂停仍优先保护。后台标签页隐藏时减少刷新，重新可见时刷新；清理任务不创建空账号数据库，并释放空闲归档账号连接。

账号切换：一次读取规则、素材、快捷话术、代理及备份配置，不再串行请求各接口；旧接口继续保留。按当前页加载消息和统计，账号切换期间禁用旧页面操作。消息状态计数及未读统计按数据库写入版本缓存，写入后重新计算；离线已有历史的扫码账号仍计入未读。

数据库维护：公共事务处理及字段检查复用；跨设备备份按字段组合复用预编译写入语句，格式不变。总览订阅所有账号的无正文更新事件，客户消息仍只刷新当前账号。

后台空闲优化：总览合并统计请求并跳过无变化重绘；页面轮询由三个常驻定时器改为按可见面板调度，实时连接正常时不启用消息补偿轮询。扫码断线时等待在途操作结束再重新连接，忽略旧连接事件，连接恢复只触发一次消息队列恢复。

统计查询：按六个时间段分别走时间索引，以两条 UNION ALL 查询完成消息和人工回复统计；Mac CI 的 2 万条消息、50 轮基准中比原有缓存查询快约 17%，全表条件聚合约慢 44%。

批量已读：单条更新沿用原路径；选择 20 条及以上时使用单条 JSON1 更新，Mac CI 基准中 20 条/200 条分别比逐条事务快约 28%/32%；不支持 JSON1 的运行环境自动回退原路径。

## 原生 Lite 运行及迁移

`node scripts/lite-host.cjs --self-test` 在已安装 Node.js 24 与项目依赖的开发环境中验证无 Electron 后台启动。共享原有扫码引擎、代理、数据库及网页管理服务。

开发人员可通过 `node scripts/lite-host.cjs --data-dir DIR --key-file FILE --port 8765` 启动独立测试实例。数据目录必须是新目录，密钥文件由开发人员在目录之外安全提供（32 字节随机二进制，Unix 权限 0600；Windows 需自行限制 ACL）。实验版配置和扫码凭据采用 AES-256-GCM 加密；密钥文件不是系统钥匙串，不能直接打开或迁移 Electron 的加密数据。默认监听 127.0.0.1，首次仍需设置访问密码。退出使用 Ctrl+C，等待业务空闲；异常退出留下的 .running 锁仅在确认原进程已退出后手动清理。

macOS Apple Silicon 可在 Node.js 24 arm64（建议官方发行版）及 Xcode 命令行工具环境执行 `bash scripts/build-lite-mac.sh`，生成 `dist-lite/AutoMsg-Lite-版本-mac-arm64.zip`。实验原生菜单栏使用系统钥匙串保存 32 字节主密钥，通过私有管道交给独立 Node 服务；使用单独的 AutoMsg Lite 数据目录及动态本机端口。菜单提供打开管理后台、运行状态与空闲退出。旧 Electron 数据不自动迁移；已有数据但密钥缺失时停止启动。

旧版内置扫码账号迁移：在原客户端的账号备份中导出 `.amsg` 加密文件，在 Lite 设置 → 旧版数据迁移中选择文件、输入备份密码，即可新建归档账号并导入客户、消息、素材、规则。无需手动建空账号；恢复后重新扫码并设置代理，确认无误再开启自动回复。登录凭据、代理密钥、通知配置不迁移。Cloud API 和 WAHA 仍按原备份导入流程操作。

Lite 仅使用 Webhook 消息通知。CI 提供两端 Lite ZIP，Release 仅发布原生客户端。程序启动及每 15 分钟自动检查 Lite 专用更新包，校验 SHA-256、目标、版本、ABI，下载后显示确认安装按钮，手动确认后安全重启 Node 服务，保留本机端口；若 20 秒内仍忙碌则恢复操作并提示重试。网页检测后台重新启动后自动刷新；启动检查失败回退。内核、原生壳或依赖变化需要完整 Lite ZIP。只有通过正式签名及公证的发布才进入正式版渠道。真实菜单栏、钥匙串交互和跨版本更新需在 Mac 上验收。

钉钉通知：在设置 → 消息通知选择钉钉群机器人，填写群机器人 HTTPS Webhook；启用加签时填写 SEC 密钥。关键词安全模式可使用 AutoMsg。先点击发送测试（仅发送虚构客户数据，不保存表单），再启用并保存。地址与加签密钥不通过读取配置接口返回。Lite 采用同一 Webhook 通知模块，不计划新增原生桌面通知。

Windows x64 Lite：在 Windows 10/11（.NET Framework 4.8、Node.js 24 x64 开发环境）执行 `pwsh -File scripts/build-lite-win.ps1`，构建独立 ZIP。解压后运行 AutoMsgLite.exe，任务栏托盘打开管理后台；内置 Node.js，无 Electron。配置主密钥由当前 Windows 用户 DPAPI 保护，数据位于 LocalAppData 下独立的 AutoMsg Lite 目录。退出时通过私有管道通知后台安全退出，热更新沿用 Lite 校验和回滚逻辑。未配置 Windows 签名证书时 ZIP 为测试版，真实托盘和跨版本行为仍需 Windows 实机验收。Mac 与 Windows 共享 Lite 业务更新包，原生壳或依赖改变需完整更新。

界面聊天记录、异常日志、备份日期、Webhook 通知和今日/周/月统计统一使用北京时间（UTC+8）；JSON Webhook 时间带 +08:00 偏移，数据库时间戳和协议签名时间不变。规则已有的自定义执行时区保持原样。

VLESS：在账号管理的代理库粘贴 `vless://` 分享链接，再为账号选择此代理；也可直接填入账号自定义代理。支持 TCP/RAW、WebSocket、gRPC、XHTTP、HTTPUpgrade 及 TLS/REALITY（具体组合以 Xray 支持为准），不支持自定义加密、关闭 TLS 验证或未识别扩展参数。内置 Xray-core v26.10.31，官方发布 ZIP 以固定 SHA-256 验证，仅复制内核和许可说明；构建时验证典型配置及本地启动。每个代理连接使用独立的本机认证 HTTP 桥接，关闭会话时释放，不修改系统代理。节点 UUID 等配置不出现在公开接口或日志；检测出口仅验证当前节点的探测请求，不代表真实 WhatsApp 全链路已验收。Xray 源码及许可：https://github.com/XTLS/Xray-core/tree/v26.10.31 。新增内核需要完整安装包更新一次。
