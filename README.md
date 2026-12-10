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
