<!-- 此文件由 npm run docs:api 自动生成，请修改 src/features/api-guide/model/apiCatalog*.ts 后重新生成。 -->

# 自定义邮箱

**Custom mail**

连接任意标准 IMAP/SMTP 邮箱，按需读取收件箱并通过其 SMTP 发件。

> Connect any standard IMAP/SMTP mailbox, read its inbox on demand, and send through its SMTP server.

本分类共 **11** 个端点。返回 [完整 API 索引](README.md) 或 [API 架构与安全说明](../API.md)。

<!-- endpoint:GET /api/custom-mail/accounts catalog:ec1ba24fdf02 -->
## `GET /api/custom-mail/accounts`

**列出自定义邮箱账号 / List custom mail accounts**

返回功能开关状态和当前用户已连接账号的脱敏信息，不返回密码。

> Return the feature flag and sanitized metadata of accounts connected by the current user, without passwords.

| 项目 | 内容 |
| --- | --- |
| 认证 | 登录用户；支持 Session Cookie 或 Access Token |
| 请求 | No parameters |
| 成功响应 | 200 · { enabled, accounts } |

> 注意：未配置 MAIL_CREDENTIALS_KEY 或 CUSTOM_MAIL_CREDENTIALS_KEY 时 enabled 为 false。
>
> Note: enabled is false until MAIL_CREDENTIALS_KEY or CUSTOM_MAIL_CREDENTIALS_KEY is configured.

### cURL 示例

```bash
curl --request GET \
  --url "https://mail.example.com/api/custom-mail/accounts" \
  --header "Authorization: Bearer om_at_..."
```

<!-- endpoint:POST /api/custom-mail/accounts catalog:ae892b2acc2d -->
## `POST /api/custom-mail/accounts`

**连接自定义邮箱 / Connect a custom mailbox**

用自选的 IMAP 主机、端口和加密方式验证登录，可选同时验证 SMTP，然后加密保存凭据。

> Validate IMAP with a self-chosen host, port, and transport security, optionally validate SMTP too, then encrypt the credentials.

| 项目 | 内容 |
| --- | --- |
| 认证 | 登录用户；支持 Session Cookie 或 Access Token |
| 请求 | JSON · name, email, password, imapHost, imapPort?, imapSecurity?, username?, smtpHost?, smtpPort?, smtpSecurity?, smtpUsername?, smtpPassword? |
| 成功响应 | 201 · { account } |

> 注意：imapSecurity / smtpSecurity 取值 ssl | starttls | none，默认 ssl。
>
> Note: imapSecurity / smtpSecurity accept ssl | starttls | none and default to ssl.

> 注意：同一邮箱地址只能被一个账号占用，连接后会在 mailboxes 中登记为隐藏地址。
>
> Note: An address can belong to only one account and is registered as a hidden mailbox after connecting.

### cURL 示例

```bash
curl --request POST \
  --url "https://mail.example.com/api/custom-mail/accounts" \
  --header "Authorization: Bearer om_at_..." \
  --header "Content-Type: application/json" \
  --data '{
  "name": "自建邮箱",
  "email": "me@example.org",
  "password": "app-password",
  "imapHost": "imap.example.org",
  "imapPort": 993,
  "imapSecurity": "ssl"
}'
```

<!-- endpoint:PATCH /api/custom-mail/accounts/:id catalog:589895e62791 -->
## `PATCH /api/custom-mail/accounts/{id}`

**重命名自定义邮箱账号 / Rename a custom mail account**

修改当前用户指定账号的备注名称。

> Change the display name of the selected account owned by the current user.

| 项目 | 内容 |
| --- | --- |
| 认证 | 登录用户；支持 Session Cookie 或 Access Token |
| 请求 | Path · id; JSON · name |
| 成功响应 | 200 · { account } |

### cURL 示例

```bash
curl --request PATCH \
  --url "https://mail.example.com/api/custom-mail/accounts/resource_id" \
  --header "Authorization: Bearer om_at_..." \
  --header "Content-Type: application/json" \
  --data '{
  "name": "工作邮箱"
}'
```

<!-- endpoint:PUT /api/custom-mail/accounts/:id/credential catalog:4349ac0fd053 -->
## `PUT /api/custom-mail/accounts/{id}/credential`

**更新自定义邮箱密码 / Update a custom mail credential**

先验证新的 IMAP 或 SMTP 密码，再替换密文；验证失败时保留原凭据。

> Validate the new IMAP or SMTP password before replacing the ciphertext; keep the existing credential when validation fails.

| 项目 | 内容 |
| --- | --- |
| 认证 | 登录用户；支持 Session Cookie 或 Access Token |
| 请求 | Path · id; JSON · password? \| smtpPassword? |
| 成功响应 | 200 · { account } |

> 注意：响应不会包含新旧凭据。
>
> Note: The response never contains the old or new credential.

### cURL 示例

```bash
curl --request PUT \
  --url "https://mail.example.com/api/custom-mail/accounts/resource_id/credential" \
  --header "Authorization: Bearer om_at_..." \
  --header "Content-Type: application/json" \
  --data '{
  "password": "new-app-password"
}'
```

<!-- endpoint:POST /api/custom-mail/accounts/:id/verify catalog:441674cbc71f -->
## `POST /api/custom-mail/accounts/{id}/verify`

**重新验证自定义邮箱连接 / Re-verify a custom mail account**

重新登录 IMAP（已配置时含 SMTP）并记录验证结果与时间。

> Sign in to IMAP again (and SMTP when configured) and record the validation result and time.

| 项目 | 内容 |
| --- | --- |
| 认证 | 登录用户；支持 Session Cookie 或 Access Token |
| 请求 | Path · id |
| 成功响应 | 200 · { ok: true, validatedAt } |

### cURL 示例

```bash
curl --request POST \
  --url "https://mail.example.com/api/custom-mail/accounts/resource_id/verify" \
  --header "Authorization: Bearer om_at_..."
```

<!-- endpoint:DELETE /api/custom-mail/accounts/:id catalog:f42bbaef3ce9 -->
## `DELETE /api/custom-mail/accounts/{id}`

**断开自定义邮箱 / Disconnect a custom mailbox**

删除账号与凭据密文并停用对应的隐藏邮箱，不修改服务器上的邮件。

> Delete the account and encrypted credentials and deactivate its hidden mailbox without changing server-side mail.

| 项目 | 内容 |
| --- | --- |
| 认证 | 登录用户；支持 Session Cookie 或 Access Token |
| 请求 | Path · id |
| 成功响应 | 200 · { ok: true } |

### cURL 示例

```bash
curl --request DELETE \
  --url "https://mail.example.com/api/custom-mail/accounts/resource_id" \
  --header "Authorization: Bearer om_at_..."
```

<!-- endpoint:GET /api/custom-mail/accounts/:id/inbox catalog:1ae8aebb3ce7 -->
## `GET /api/custom-mail/accounts/{id}/inbox`

**读取自定义邮箱收件箱 / List a custom mailbox inbox**

按需通过 IMAP EXAMINE + UID SEARCH 读取 INBOX 摘要，可在服务器上搜索主题、联系人与正文。

> Read INBOX summaries on demand over IMAP EXAMINE + UID SEARCH, optionally searching subjects, contacts, and body text on the server.

| 项目 | 内容 |
| --- | --- |
| 认证 | 登录用户；支持 Session Cookie 或 Access Token |
| 请求 | Path · id; Query · limit?(1–50), q? |
| 成功响应 | 200 · { messages } |

### cURL 示例

```bash
curl --request GET \
  --url "https://mail.example.com/api/custom-mail/accounts/custom_mail_id/inbox?limit=20&q=invoice" \
  --header "Authorization: Bearer om_at_..."
```

<!-- endpoint:GET /api/custom-mail/accounts/:id/inbox/:uid catalog:696c72039e89 -->
## `GET /api/custom-mail/accounts/{id}/inbox/{uid}`

**读取自定义邮箱邮件正文 / Read a custom mail message**

按数字 UID 读取受大小限制的邮件正文，未读邮件会尝试同步标记 \Seen。

> Read a size-limited message by numeric UID and try to mark an unread message as \Seen on the server.

| 项目 | 内容 |
| --- | --- |
| 认证 | 登录用户；支持 Session Cookie 或 Access Token |
| 请求 | Path · id, uid |
| 成功响应 | 200 · { message } |

> 注意：uid 必须是规范的 32 位正整数，其他写法返回 400。
>
> Note: uid must be a canonical positive 32-bit integer; any other form returns 400.

### cURL 示例

```bash
curl --request GET \
  --url "https://mail.example.com/api/custom-mail/accounts/resource_id/inbox/123" \
  --header "Authorization: Bearer om_at_..."
```

<!-- endpoint:GET /api/custom-mail/accounts/:id/sent catalog:e724dfce8721 -->
## `GET /api/custom-mail/accounts/{id}/sent`

**读取自定义邮箱发件记录 / List sent custom mail messages**

读取或搜索该隐藏邮箱最近 20 条 OmniMail 发件记录及排队、成功或失败状态。

> List or search the 20 most recent OmniMail outbound records of the hidden mailbox with queued, sent, or failed status.

| 项目 | 内容 |
| --- | --- |
| 认证 | 登录用户；支持 Session Cookie 或 Access Token |
| 请求 | Path · id; Query · q? |
| 成功响应 | 200 · { messages } |

### cURL 示例

```bash
curl --request GET \
  --url "https://mail.example.com/api/custom-mail/accounts/custom_mail_id/sent?q=invoice" \
  --header "Authorization: Bearer om_at_..."
```

<!-- endpoint:GET /api/custom-mail/accounts/:id/sent/:messageId catalog:16912f69ec7d -->
## `GET /api/custom-mail/accounts/{id}/sent/{messageId}`

**读取自定义邮箱发件正文 / Read a sent custom mail message**

从受当前用户约束的 D1 和 R2 记录读取发件正文与投递状态。

> Read outbound content and delivery state from user-scoped D1 and R2 records.

| 项目 | 内容 |
| --- | --- |
| 认证 | 登录用户；支持 Session Cookie 或 Access Token |
| 请求 | Path · id, messageId |
| 成功响应 | 200 · { message } |

### cURL 示例

```bash
curl --request GET \
  --url "https://mail.example.com/api/custom-mail/accounts/resource_id/sent/message_id" \
  --header "Authorization: Bearer om_at_..."
```

<!-- endpoint:POST /api/custom-mail/accounts/:id/messages catalog:24d3765f3a15 -->
## `POST /api/custom-mail/accounts/{id}/messages`

**通过自定义邮箱发信 / Send through a custom mailbox**

用该账号配置的 SMTP 服务器异步发信，并复用 OmniMail 的幂等、限速、队列和失败保护。

> Send asynchronously through the SMTP server configured for the account, reusing OmniMail idempotency, rate limits, queueing, and failure protection.

| 项目 | 内容 |
| --- | --- |
| 认证 | 登录用户；支持 Session Cookie 或 Access Token |
| 请求 | Path · id; JSON · to, subject, text, idempotencyKey |
| 成功响应 | 200/202 · { message } |

> 注意：账号未配置 SMTP 时返回 409；缺少发信权限返回 403。
>
> Note: Returns 409 when the account has no SMTP settings and 403 without send permission.

> 注意：当前额外执行每日 50 封硬上限；相同 idempotencyKey 不会重复入队。
>
> Note: A hard cap of 50 messages per day is enforced; the same idempotencyKey is not queued twice.

### cURL 示例

```bash
curl --request POST \
  --url "https://mail.example.com/api/custom-mail/accounts/resource_id/messages" \
  --header "Authorization: Bearer om_at_..." \
  --header "Content-Type: application/json" \
  --data '{
  "to": "recipient@example.net",
  "subject": "Hello",
  "text": "Message body",
  "idempotencyKey": "request_12345678"
}'
```
