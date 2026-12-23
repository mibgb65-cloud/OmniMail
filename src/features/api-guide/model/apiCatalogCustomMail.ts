import { localized as l, type ApiEndpoint } from './apiCatalogTypes'

export const customMailEndpoints: ApiEndpoint[] = [
  {
    method: 'GET', path: '/api/custom-mail/accounts', group: 'customMail', auth: 'authenticated',
    title: l('列出自定义邮箱账号', 'List custom mail accounts'),
    description: l('返回功能开关状态和当前用户已连接账号的脱敏信息，不返回密码。', 'Return the feature flag and sanitized metadata of accounts connected by the current user, without passwords.'),
    request: 'No parameters', response: '200 · { enabled, accounts }',
    notes: [l('未配置 MAIL_CREDENTIALS_KEY 或 CUSTOM_MAIL_CREDENTIALS_KEY 时 enabled 为 false。', 'enabled is false until MAIL_CREDENTIALS_KEY or CUSTOM_MAIL_CREDENTIALS_KEY is configured.')],
  },
  {
    method: 'POST', path: '/api/custom-mail/accounts', group: 'customMail', auth: 'authenticated',
    title: l('连接自定义邮箱', 'Connect a custom mailbox'),
    description: l('用自选的 IMAP 主机、端口和加密方式验证登录，可选同时验证 SMTP，然后加密保存凭据。', 'Validate IMAP with a self-chosen host, port, and transport security, optionally validate SMTP too, then encrypt the credentials.'),
    request: 'JSON · name, email, password, imapHost, imapPort?, imapSecurity?, username?, smtpHost?, smtpPort?, smtpSecurity?, smtpUsername?, smtpPassword?',
    response: '201 · { account }',
    exampleBody: {
      name: '自建邮箱', email: 'me@example.org', password: 'app-password',
      imapHost: 'imap.example.org', imapPort: 993, imapSecurity: 'ssl',
    },
    notes: [
      l('imapSecurity / smtpSecurity 取值 ssl | starttls | none，默认 ssl。', 'imapSecurity / smtpSecurity accept ssl | starttls | none and default to ssl.'),
      l('同一邮箱地址只能被一个账号占用，连接后会在 mailboxes 中登记为隐藏地址。', 'An address can belong to only one account and is registered as a hidden mailbox after connecting.'),
    ],
  },
  {
    method: 'PATCH', path: '/api/custom-mail/accounts/:id', group: 'customMail', auth: 'authenticated',
    title: l('重命名自定义邮箱账号', 'Rename a custom mail account'),
    description: l('修改当前用户指定账号的备注名称。', 'Change the display name of the selected account owned by the current user.'),
    request: 'Path · id; JSON · name', response: '200 · { account }',
    exampleBody: { name: '工作邮箱' },
  },
  {
    method: 'PUT', path: '/api/custom-mail/accounts/:id/credential', group: 'customMail', auth: 'authenticated',
    title: l('更新自定义邮箱密码', 'Update a custom mail credential'),
    description: l('先验证新的 IMAP 或 SMTP 密码，再替换密文；验证失败时保留原凭据。', 'Validate the new IMAP or SMTP password before replacing the ciphertext; keep the existing credential when validation fails.'),
    request: 'Path · id; JSON · password? | smtpPassword?', response: '200 · { account }',
    exampleBody: { password: 'new-app-password' },
    notes: [l('响应不会包含新旧凭据。', 'The response never contains the old or new credential.')],
  },
  {
    method: 'POST', path: '/api/custom-mail/accounts/:id/verify', group: 'customMail', auth: 'authenticated',
    title: l('重新验证自定义邮箱连接', 'Re-verify a custom mail account'),
    description: l('重新登录 IMAP（已配置时含 SMTP）并记录验证结果与时间。', 'Sign in to IMAP again (and SMTP when configured) and record the validation result and time.'),
    request: 'Path · id', response: '200 · { ok: true, validatedAt }',
  },
  {
    method: 'DELETE', path: '/api/custom-mail/accounts/:id', group: 'customMail', auth: 'authenticated',
    title: l('断开自定义邮箱', 'Disconnect a custom mailbox'),
    description: l('删除账号与凭据密文并停用对应的隐藏邮箱，不修改服务器上的邮件。', 'Delete the account and encrypted credentials and deactivate its hidden mailbox without changing server-side mail.'),
    request: 'Path · id', response: '200 · { ok: true }',
  },
  {
    method: 'GET', path: '/api/custom-mail/accounts/:id/inbox', group: 'customMail', auth: 'authenticated',
    title: l('读取自定义邮箱收件箱', 'List a custom mailbox inbox'),
    description: l('按需通过 IMAP EXAMINE + UID SEARCH 读取 INBOX 摘要，可在服务器上搜索主题、联系人与正文。', 'Read INBOX summaries on demand over IMAP EXAMINE + UID SEARCH, optionally searching subjects, contacts, and body text on the server.'),
    request: 'Path · id; Query · limit?(1–50), q?', response: '200 · { messages }',
    examplePath: '/api/custom-mail/accounts/custom_mail_id/inbox?limit=20&q=invoice',
  },
  {
    method: 'GET', path: '/api/custom-mail/accounts/:id/inbox/:uid', group: 'customMail', auth: 'authenticated',
    title: l('读取自定义邮箱邮件正文', 'Read a custom mail message'),
    description: l('按数字 UID 读取受大小限制的邮件正文，未读邮件会尝试同步标记 \\Seen。', 'Read a size-limited message by numeric UID and try to mark an unread message as \\Seen on the server.'),
    request: 'Path · id, uid', response: '200 · { message }',
    notes: [l('uid 必须是规范的 32 位正整数，其他写法返回 400。', 'uid must be a canonical positive 32-bit integer; any other form returns 400.')],
  },
  {
    method: 'GET', path: '/api/custom-mail/accounts/:id/sent', group: 'customMail', auth: 'authenticated',
    title: l('读取自定义邮箱发件记录', 'List sent custom mail messages'),
    description: l('读取或搜索该隐藏邮箱最近 20 条 OmniMail 发件记录及排队、成功或失败状态。', 'List or search the 20 most recent OmniMail outbound records of the hidden mailbox with queued, sent, or failed status.'),
    request: 'Path · id; Query · q?', response: '200 · { messages }',
    examplePath: '/api/custom-mail/accounts/custom_mail_id/sent?q=invoice',
  },
  {
    method: 'GET', path: '/api/custom-mail/accounts/:id/sent/:messageId', group: 'customMail', auth: 'authenticated',
    title: l('读取自定义邮箱发件正文', 'Read a sent custom mail message'),
    description: l('从受当前用户约束的 D1 和 R2 记录读取发件正文与投递状态。', 'Read outbound content and delivery state from user-scoped D1 and R2 records.'),
    request: 'Path · id, messageId', response: '200 · { message }',
  },
  {
    method: 'POST', path: '/api/custom-mail/accounts/:id/messages', group: 'customMail', auth: 'authenticated',
    title: l('通过自定义邮箱发信', 'Send through a custom mailbox'),
    description: l('用该账号配置的 SMTP 服务器异步发信，并复用 OmniMail 的幂等、限速、队列和失败保护。', 'Send asynchronously through the SMTP server configured for the account, reusing OmniMail idempotency, rate limits, queueing, and failure protection.'),
    request: 'Path · id; JSON · to, subject, text, idempotencyKey', response: '200/202 · { message }',
    exampleBody: { to: 'recipient@example.net', subject: 'Hello', text: 'Message body', idempotencyKey: 'request_12345678' },
    notes: [
      l('账号未配置 SMTP 时返回 409；缺少发信权限返回 403。', 'Returns 409 when the account has no SMTP settings and 403 without send permission.'),
      l('当前额外执行每日 50 封硬上限；相同 idempotencyKey 不会重复入队。', 'A hard cap of 50 messages per day is enforced; the same idempotencyKey is not queued twice.'),
    ],
  },
]
