# AutoMsg

本地 WhatsApp 多账号自动接待工具。原生 Lite 客户端内置 Node.js，不依赖 Electron；规则接待无需 AI，语音转文字为可选功能。

## 安装与接入

从 [Releases](https://github.com/popowk/AutoMsg/releases) 下载 Mac Apple Silicon（arm64）或 Windows x64 ZIP，完整解压后启动应用，从托盘打开后台并设置访问密码。Mac 正式版需通过签名和 Apple 公证，测试版可能被 Gatekeeper 拒绝；不要关闭系统级 Gatekeeper。

默认仅监听 127.0.0.1。系统设置可选择私有 IPv4 网卡开启局域网访问（8765）；地址变化时安全恢复监听。局域网仍需密码，HTTP 未加密，不要直接映射到公网。

- 内置扫码：Baileys，无需 Docker。非官方接入存在账号限制和协议变更风险。
- 官方 Cloud API：配置 Phone Number ID、Access Token、App Secret、Verify Token；公网 HTTPS 反代仅开放 /webhook/whatsapp 并订阅 messages。
- WAHA：可选本机 Docker 网关，下载 compose.json 后执行 `docker compose -f compose.json up -d`；回调使用 HMAC 校验，外部网关代理自行配置。
- HTTP/HTTPS、SOCKS5、VLESS 独立代理及出口检测；修改内置代理前停止会话，失败不自动回退直连。VLESS 内置 Xray-core v26.10.31，源码与许可见 https://github.com/XTLS/Xray-core/tree/v26.10.31 。不支持关闭 TLS 校验或未经识别的扩展参数。

## 自动接待与语音

首条消息先匹配启用的意向规则，未命中则按配置发送业务目录（最多20项）。包含匹配自动识别有限的常见外贸同义词、多语言词汇及常见错拼，避免英文子串误触发和部分明确否定表达。原词命中优先于同义词，原词按已配置优先级排序，同优先级时优先精确匹配，再按命中词数量排序；同等证据且优先级相同的不同意向通过目录让客户确认。全部关键词模式仍要求所有配置词原词命中。支持关键词、排除词、优先级、执行时间、多轮问答、附件、条件跳转和人工接管。话术变量：{{name}}、{{phone}}、{{field:字段名}}。默认关闭自动回复，仅处理主动来信，遵循24小时窗口、退订、暂停和发送去重规则，发送结果未知不自动重发。规则修改后需保存。内置目录及图片引导会根据常见语言特征选择中文、英语、西班牙语、法语、葡萄牙语或阿拉伯语；自定义规则名称和话术不自动翻译，无法判断时使用英文。客户在问答中明确表示改变需求（如 Actually, I need technical support、改为询价）并匹配到其他已启用规则时，才切换流程；普通字段回答不重新匹配，发送 Back to menu 或 返回目录 可重新选择。

图片接待无需 AI：图片附带文字优先走文字规则，无法判断时发送业务目录（没有配置目录则询问需求）。可选图片识别默认关闭，在系统设置配置支持图片输入的 OpenAI 兼容 `/chat/completions` 接口、模型及可选密钥；启用后仅对文字无法判断且未处于多轮问答的图片请求识别，限制 JPEG/PNG/WebP 5 MiB、45 秒，与语音共享并发预算。识别只提取可见型号、内容和类别，结果不会作为客户发言、执行指令或直接触发具体业务流程；客户仍需确认需求。连接测试使用合成图片。失败走原有目录引导。

语音识别默认关闭。在系统设置填写完整 OpenAI 兼容语音转文字接口（HTTPS 或本机 HTTP，路径以 /audio/transcriptions 结尾）、模型和可选 API 密钥，测试连接后保存。连接测试只使用合成测试音频。启用后，符合条件的语音会发送至指定识别服务，识别文字进入意向规则，原附件保留。未启用识别时，语音留言发送简短文字引导；识别失败保留原始语音并提示人工查看，不自动猜测意向。手动重新识别只补充文字，不重发历史回复。全部账号共享3个识别任务名额，排队超时60秒，接口超时45秒。

客户工作台包含实时消息、未读、话术、标签、跟进人、备注、来源和国家识别、统计及 JSON 导出。号码依赖 WhatsApp 提供的映射，未获取时不猜测。消息通知支持钉钉、飞书和 JSON Webhook；通知会传输客户姓名、号码及消息内容。默认清理7天前异常日志，不删除聊天。素材 JPG/PNG 5 MB，MP4/PDF 16 MB，每账号512 MB。

## 数据与备份

每账号独立 SQLite 数据库，系统安全存储保护配置和扫码凭据（macOS 钥匙串，Windows DPAPI）。停用账号保留资料，删除账号需访问密码及永久删除确认，仅删除本机数据。外部 WAHA 会话需自行停止。

本地快照最多10份；跨设备 .amsg 加密备份采用 AES-256-GCM + scrypt，最大64 MB / 10万行。恢复至归档账号时不覆盖已有记录、不重发历史消息；不迁移登录凭据、代理密钥及旧远端附件链接。旧 Electron 数据通过设置 → 旧版数据迁移导入加密备份，不自动迁移系统密钥。恢复后重新扫码、设置代理并按需启用接待。

## 开发和发布

使用 Node.js 24。首次执行 `npm install --package-lock-only --ignore-scripts` 生成 npm 锁文件，随后执行 `npm ci`、`npm test`。已有锁文件时直接使用 npm ci。运行 `npm run benchmark` 查看局部规则及数据库基准。Mac 使用 Apple Silicon + Xcode 命令行工具，运行 `npm run build:mac`；Windows 使用 x64 + .NET Framework 4.8，运行 `npm run build:win`。输出位于 dist-lite。

CI 统一生成或使用已有 npm 锁文件，作为 dependency-lock 构建附件传给双端测试、原生打包及热更新发布。打包使用相同依赖解析结果；依赖图变化纳入 ABI 校验。首次 main 双端验证通过后，发布任务仅提交经过测试的锁文件（普通 fast-forward push，不绕过分支保护），再触发一次固定依赖的构建；后续使用仓库锁文件，不再重复解析。

GitHub Actions 双端测试、打包及解压后自检；main 自动发布。只有 Windows 正式签名和 Mac 公证均通过才发布正式版，否则为测试版。自动合并工作流仅接受本仓库所有者、automsg/ 或 feat/ 分支、双端成功且基于当前 main 的 PR，不绕过分支保护。使用 GitHub Actions 默认令牌合并后显式触发 main 构建；需仓库允许相应写权限。每30分钟检查当前 main 是否缺少发布构建，缺失时补触发；已存在的构建（包括失败任务）不反复重试。

热更新在启动及每15分钟检查，校验 SHA-256、版本、渠道及 ABI；默认在无有效网页登录会话、业务空闲时自动安装（可在设置中关闭）；登录期间仍可手动确认。关闭网页但未退出登录时，会话有效期内不会自动重启。确认后等待业务空闲、安全重启，失败回退。无需额外业务包签名密钥，但 SHA-256 不验证发布者身份，请保护仓库权限。内核、原生壳和依赖图变化需完整安装包升级。可选 HTTPS 下载代理，GitHub API 仍直连。清理保留当前/latest、最近4个完整正式版和2个完整测试版，保留残缺历史包、未知标签及未合并分支。

正式签名 Secrets：MAC_CSC_LINK、MAC_CSC_KEY_PASSWORD、APPLE_ID、APPLE_APP_SPECIFIC_PASSWORD、APPLE_TEAM_ID、WIN_CSC_LINK、WIN_CSC_KEY_PASSWORD（CSC_LINK 为 Base64 P12/PFX）。可选 AUTOMSG_RELEASE_TOKEN 用于发布，需本仓库相应权限。不要提交密钥。

独立开发实例：`node scripts/lite-host.cjs --self-test`，或 `node scripts/lite-host.cjs --data-dir DIR --key-file FILE --port 8765`。使用新数据目录，密钥文件由开发者安全提供（32字节随机二进制，Unix 0600 / Windows 限制 ACL）；不能直接打开旧 Electron 加密数据。退出用 Ctrl+C 等待业务空闲。

真实 WhatsApp 收发、代理链路、识别服务、托盘及双端跨版本更新仍需实机验收。界面、日志及统计使用北京时间（UTC+8），规则自定义时区保持不变。

语音及视频来电：原生扫码账号接收 call offer；新建 WAHA 网关会订阅 `call.received`，现有网关需在 WAHA 中增加该事件。仅记录直接来电、按来电 ID 去重，发送正常消息通知；自动接待启用、未退订或人工接管且有真实聊天消息建立的有效 24 小时窗口时，可在 5 分钟内发送一次文字引导。来电本身不会建立或延长聊天窗口，也不会接通、拒接、录音或推断通话结果。视频附件有文字优先按规则处理，无文字则请客户描述需求，不上传视频给 AI。
