# iCloud 垃圾邮件读取实施计划

- 状态：Web 与 Worker 已实现，自动化验证见下文；真实 iCloud 测试账号复验及发布待完成。
- 计划日期：2026-11-28。
- 需求来源：[Issue #25：iCloud 垃圾邮件里的验证码能否在 OmniMail 查看](https://github.com/mibgb65-cloud/OmniMail/issues/25)。
- 推荐工作分支：从开工时的最新 `main` 创建 `codex/icloud-junk-mail`。

## 1. 目标与范围

已配置应用专用密码的用户，可以在 OmniMail Web 的 iCloud 工作区主动切换到「垃圾邮件」，查找并打开被 iCloud 误判的验证码。默认仍进入收件箱，两个文件夹不合并。

- 首版支持垃圾邮件的列表、当前范围内的搜索和正文；账号及主邮箱／隐藏地址筛选保留。
- 垃圾邮件只读：不标记已读、不移动、不删除，不加载远程图片。复用当前的邮件正文隔离渲染和外部链接确认。
- 仅配置 Cookie 的账号继续使用原有收件箱摘要；垃圾邮件不走 Cookie 回退。界面提示需要应用专用密码。
- 不改后台索引、定时同步、未读聚合、Telegram 或其他通知；不改 D1 数据结构。Float、Android 及桌面原生端不新增入口，旧客户端接口行为不变。

| 方案 | 取舍 |
| --- | --- |
| 独立入口，用户打开时按需读取 IMAP | 能在 OmniMail 找到邮件，且不改变默认收信和通知行为；首版采用 |
| 混入收件箱或纳入后台索引 | 查找省一步，但会让垃圾邮件进入默认视图，且扩大缓存、通知和数据迁移范围；不采用 |
| 仅引导到 iCloud.com | 可作为上线前的临时办法，但没有解决 OmniMail 内看不到邮件的问题 |

## 2. 实施顺序

### 任务一：确认 iCloud IMAP 的垃圾邮件目录

- [ ] 用自有或获授权的 iCloud 测试账号，在 iCloud Mail 将自发的测试邮件标为垃圾邮件。使用应用专用密码，确认 Apple 实际返回的 `LIST` 形式、可选文件夹和 `UIDVALIDITY`，并验证能读取测试邮件。
- [x] 优先识别 `LIST` 返回的 `\Junk` 属性；[公开的第三方 iCloud IMAP 实测](https://github.com/jason21wc/apple-mail-mcp/blob/main/docs/research/imap-thread-strategies.md#icloud--mailbox-shape) 在未声明 `SPECIAL-USE` 的账号上列出了 `Junk`，因此只兼容服务器实际列出的可选中、未标记为其他用途的精确目录名 `Junk`。不猜测本地化名称，不回退到 `INBOX` 或 `\Trash`。该资料不能替代本项目实测。
- [x] 用脱敏模拟响应编写测试；不记录应用专用密码、Cookie、真实邮件内容或原始 IMAP 响应。

### 任务二：扩展 Worker 的按需读取

- [x] 在现有 `GET /api/icloud/inbox` 和 `GET /api/icloud/inbox/:uid` 增加可选 `folder=inbox|junk`，省略时维持原行为。只接受固定枚举；继续验证账号归属、搜索范围及请求上限。前端不传 IMAP 目录名；服务端发现的目录名按协议解析、校验并引用后才用于命令。
- [x] `junk` 只走 IMAP。列表、搜索及详情都在解析出的垃圾邮件目录执行；保留现有日期及条数边界。详情使用 `EXAMINE` 和 `BODY.PEEK`，不执行 `STORE`。收件箱详情的标记已读逻辑不变。
- [x] 垃圾邮件列表返回当前文件夹的 `uidValidity`；详情要求带回该值，并在同一 IMAP 会话打开目录后比对。垃圾邮件的 `UID` 和 `UIDVALIDITY` 只接受合法的正 32 位无符号整数。目录版本发生变化时提示刷新；同版本但邮件已移动或删除时返回未找到，绝不改查收件箱。
- [x] 区分垃圾邮件为空、目录不可用、缺少应用专用密码和连接故障；给用户可操作的提示，不把 Apple 原始响应或敏感信息放入错误及日志。

主要文件：[Worker API](../email-worker/src/features/icloud/icloud-api.ts)、[IMAP 客户端](../email-worker/src/features/icloud/icloud-imap.ts)。

### 任务三：接入 Web 工作区

- [x] 增加「收件箱／垃圾邮件」切换，默认收件箱；切换控件有可读标签、键盘焦点，并适配窄屏。只在用户切到垃圾邮件时发起其列表请求；刷新当前文件夹，不触发垃圾邮件后台轮询。
- [x] 请求和列表缓存按用户、账号、文件夹、地址及搜索词区分。保留收件箱详情缓存，垃圾邮件正文不缓存，每次打开重新校验 `UIDVALIDITY`。切换文件夹或账号时关闭旧正文；取消或忽略旧请求。现有通知深链仍在收件箱匹配。
- [x] 垃圾邮件视图显示独立的加载、空列表、搜索无结果及错误状态；保持现有收件箱、Cookie 摘要和隐藏地址体验。同步更新中英文文案、API 目录与生成文档。

主要文件：[Web 工作区](../src/features/icloud/components/ICloudWorkspace.tsx)、[前端 API 客户端](../src/features/icloud/api/icloud-api-client.ts)、[缓存](../src/features/icloud/model/icloudMailCache.ts)。

### 任务四：验收并准备交付

实施前基线：现有 iCloud 定向单测 7 个文件、40 项通过；尚不覆盖垃圾邮件功能。

实施后：iCloud、访问令牌权限及邮件渲染定向单测 72 项通过，iCloud Worker 集成测试 5 项通过，iCloud Web 端到端测试 10 项通过；新增垃圾邮件用例已另行以 375 像素视口复验。`npm run check` 通过。

- [x] **Worker／IMAP**：覆盖 `\Junk` 识别、目录缺失、无凭据、非法参数、账号归属、`UIDVALIDITY` 不匹配和邮件被移动；断言 Junk 不回退到 Cookie／收件箱、不执行写命令。
- [x] **Web**：收件箱和垃圾邮件各有一封相同 UID 的邮件，轮流打开显示各自的正文；切换时有旧请求未完成也不串信。验证垃圾邮件不加载远程图片，不影响收件箱已读状态及原有通知深链。
- [ ] **真实账号复验**：用测试邮件走一遍「默认收件箱看不到 → 切到垃圾邮件 → 搜到并打开 → 回到收件箱」，确认打开后不改变 iCloud 垃圾邮件的未读状态。验证通过后再准备发布说明和 Issue 回复。

建议从仓库根目录运行以下定向检查。真实账号复验与模拟测试分开记录，不能互相替代。

```powershell
npm.cmd test -- email-worker/src/features/icloud src/features/icloud
npm.cmd run test:worker -- email-worker/integration/icloud
npm.cmd run test:e2e -- e2e/icloud-workspace.e2e.ts e2e/icloud-mobile.e2e.ts
npm.cmd run check
```
