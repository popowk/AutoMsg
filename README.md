# AutoMsg

WhatsApp 规则自动接待工具。当前为 0.1.1：托盘、局域网密码管理、规则模拟、官方 WhatsApp Cloud API 接入、客户和消息记录、人工接管。

## 开发

- Node.js 24，npm install，npm test，npm start。
- 默认地址 http://127.0.0.1:8765 ，局域网使用电脑实际 IPv4 地址。
- 首次在本机设置非空密码，无用户名、复杂度要求、注册、IP 白名单或设备绑定。
- 密码使用 scrypt 加盐存储，会话使用随机令牌；配置独立于安装目录。
- HTTP 局域网传输未加密，只在可信网络使用；不建议暴露公网。
- 规则按优先级和关键词匹配，保存后立即生效，无需重启，无 AI。

## 构建及更新

npm run build（在对应系统运行）。macOS DMG/ZIP 通用架构，Windows NSIS x64。
正式签名的安装包使用 GitHub Releases 自动更新；未签名测试包不启用更新。下载校验和平台签名验证不关闭，更新安装需要重启。
签名凭据由仓库 Secrets 提供，不提交源码；尚需完成签名、实际双端安装及更新验收。

## 后续

接入 WhatsApp 官方 Cloud API 或独立通信适配器，再实现消息去重、会话状态、自动回复、人工接管、客户标签和 Webhook。

## WhatsApp Cloud API

在 Meta 开发者后台配置 WhatsApp Business 号码，填写 Phone Number ID、Access Token、App Secret 和自定义 Verify Token。通过独立 HTTPS 反向代理仅转发 `/webhook/whatsapp` 到本地服务（不要开放管理页面）。订阅 messages 事件。默认不自动发送；保存规则并勾选启用自动回复后，仅回复主动来信的客户。回调签名验证、消息 ID 去重、60 秒相同回复防重复、24 小时窗口、人工暂停和 STOP 退订已实现。失败或结果未知的发送不自动重试。凭据目前保存在本地受权限保护的配置文件中，尚未使用系统钥匙串。真实 Meta 账号尚待联调。

## 自动合并、构建、发布与清理

直接提交 main 自动触发双端测试和构建；仓库内 automsg/* 开发分支的非草稿 PR 只有在双端检查成功且 head/base 未变化时才自动合并，合并后显式触发 main 构建。其他分支与外部 PR 不自动合并。构建版本使用 package.json 的主/次版本与 GitHub Actions 运行编号（patch 不低于源码值），无需每次修改版本号。两端均有有效签名才发布正式版，否则发布仅供手动安装的 preview（无自动更新元数据）。正式版保留最近 4 个、测试版保留最近 2 个，额外保护当前及 GitHub latest；只有发布完整且识别为 AutoMsg 的历史包才会清理其 Release 和关联标签。仅删除已合并且未继续修改的 automsg/* 非保护分支。不删除其他标签或分支。旧工作流附件按 14 天保留。若发布不完整，不执行清理。

正式版 GitHub Actions secrets：MAC_CSC_LINK、MAC_CSC_KEY_PASSWORD、APPLE_ID、APPLE_APP_SPECIFIC_PASSWORD、APPLE_TEAM_ID、WIN_CSC_LINK、WIN_CSC_KEY_PASSWORD。不要将证书或密码写入代码。没有签名凭据时仍能自动构建和发布手动测试版。仓库允许 Actions，工作流自带最小写权限。

## 消息通知与意向规则

可选择通用 JSON 或飞书机器人 HTTPS Webhook。默认关闭；主动启用后，每条新收到的去重消息都会通知，包括客户姓名、号码及内容，不因是否匹配意向或人工暂停而排除。通知独立于自动回复，结果可在消息列表查看；失败不会重复发送。规则支持任一关键词、全部关键词、完全匹配、排除词及优先级，无 AI。

## 多轮意向接待

每条规则可选择普通、中、高意向，添加最多 20 个依次执行的问答步骤（文本、正整数、选择题），设置结束话术和自动转人工。客户回答存储在 SQLite；每一步成功发送后才推进，流程 30 分钟无进展后失效，规则修改或人工暂停时结束旧流程。无 AI。管理页面每 10 秒自动刷新客户和消息；当前为线性流程，尚不支持可视化条件分支或扫码接入。

若 Actions 发布返回 HTTP 403，可在仓库 Settings → Secrets and variables → Actions 创建 AUTOMSG_RELEASE_TOKEN（仅授权本仓库的 fine-grained PAT，Contents、Pull requests、Actions 为 Read and write）。仓库 Actions 工作流权限允许写入时也可直接使用 GITHUB_TOKEN。PAT 合并会触发 push，默认令牌合并才显式触发构建，避免重复构建。不要将令牌发给聊天或提交到源码。

## 多账号

支持多个官方 WhatsApp Business Phone Number ID，每个账号独立配置访问凭据、自动回复开关、意向规则、客户、消息、问答状态与数据库。共用一个签名验证回调路径；只处理签名与账号均匹配的消息。旧版账号继续使用原 messages.sqlite，新增账号使用独立数据库。默认规则在新增账号时复制，Webhook 配置全局共享、通知附带账号 ID。当前不包含非官方扫码登录。

## 客户工作台

按姓名、号码、意向搜索客户；查看独立会话；人工接管后在 24 小时服务窗口内发送文本；记录人工发送状态，不自动重试。当前账号数据按总计、今日、本周、上周、本月、上月统计（运行电脑时区）。账号连接检测、密码修改并注销所有会话；选择题支持条件跳转至后续步骤或结束。尚未包含非官方扫码登录、素材上传及真实 WhatsApp 账号验证。
