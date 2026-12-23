import { writeAudit } from '../../shared/audit/audit'
import { safeJsonArray } from '../../shared/http/api-helpers'
import type { CustomMailImapClient } from './custom-mail-imap'
import { CustomMailSmtpError, type CustomMailSmtpClient } from './custom-mail-smtp'
import { searchLikePattern } from '../../shared/mail/message-search'
import { sendOutboundMessage } from '../outbound/outbound-message'
import { validateNewMessage } from '../messages/send-message'
import { customMailCredentialsReady } from './custom-mail-credentials'
import {
  emailField,
  hostField,
  inboxLimit,
  jsonBody,
  maskedEmail,
  nameField,
  portField,
  privateJson,
  requireCustomMailEnabled,
  responseError,
  searchQuery,
  secretField,
  securityField,
} from './custom-mail-http'
import {
  CustomMailAccountStore,
  CustomMailStoreError,
  publicCustomMailAccount,
} from './custom-mail-store'
import type {
  CustomMailAccount,
  PublicCustomMailAccount,
} from './custom-mail-types'
import { isCustomMailMessageUid } from './custom-mail-types'
import type { Env, MessageRow, SessionUser, StoredBody } from '../../app/types'

async function imapClient(account: CustomMailAccount): Promise<CustomMailImapClient> {
  const { CustomMailImapClient } = await import('./custom-mail-imap')
  return new CustomMailImapClient(account)
}

async function smtpClient(account: CustomMailAccount): Promise<CustomMailSmtpClient> {
  const { CustomMailSmtpClient } = await import('./custom-mail-smtp')
  return new CustomMailSmtpClient(account)
}

async function validateAccount(
  account: CustomMailAccount,
  options: { smtp: boolean },
): Promise<void> {
  const imap = await imapClient(account)
  try {
    await imap.open()
    await imap.test()
  } finally {
    await imap.close()
  }
  if (options.smtp && account.smtpHost) {
    const smtp = await smtpClient(account)
    try {
      await smtp.open()
    } catch (error) {
      if (error instanceof CustomMailSmtpError) {
        throw new CustomMailStoreError(
          error.credentialFailure ? 400 : 502,
          error.credentialFailure
            ? 'SMTP 登录失败，请检查 SMTP 用户名和密码。'
            : error.message || 'SMTP 暂时无法连接。',
        )
      }
      throw error
    } finally {
      await smtp.close()
    }
  }
}

export async function listCustomMailAccounts(env: Env, user: SessionUser): Promise<Response> {
  try {
    const enabled = customMailCredentialsReady(env)
    const accounts = enabled ? await new CustomMailAccountStore(env, user.id).list() : []
    return privateJson({ enabled, accounts })
  } catch (error) {
    return responseError(error)
  }
}

export async function createCustomMailAccount(
  env: Env,
  user: SessionUser,
  request: Request,
  ip: string,
): Promise<Response> {
  try {
    requireCustomMailEnabled(env)
    const body = await jsonBody(request)
    const name = nameField(body.name)
    const email = emailField(body.email)
    const username = typeof body.username === 'string' && body.username.trim()
      ? secretField(body.username.trim(), 'IMAP 用户名')
      : email
    const password = secretField(body.password, 'IMAP 密码或授权码')
    const imapHost = hostField(body.imapHost, 'IMAP')
    const imapPort = portField(body.imapPort, 993, 'IMAP')
    const imapSecurity = securityField(body.imapSecurity, 'ssl')
    const smtpHost = body.smtpHost === undefined || body.smtpHost === null || body.smtpHost === ''
      ? '' : hostField(body.smtpHost, 'SMTP')
    const smtpPort = portField(body.smtpPort, smtpHost ? 465 : 0, 'SMTP')
    const smtpSecurity = securityField(body.smtpSecurity, 'ssl')
    const smtpUsername = typeof body.smtpUsername === 'string' && body.smtpUsername.trim()
      ? secretField(body.smtpUsername.trim(), 'SMTP 用户名')
      : username
    const smtpPassword = smtpHost
      ? secretField(body.smtpPassword ?? body.password, 'SMTP 密码或授权码')
      : ''
    const store = new CustomMailAccountStore(env, user.id)
    const existing = await store.list()
    if (existing.some((account) => account.email === email)) {
      throw new CustomMailStoreError(409, '这个邮箱账号已经连接。')
    }
    const account: CustomMailAccount = {
      id: `custom_mail_${crypto.randomUUID().replaceAll('-', '').slice(0, 16)}`,
      userId: user.id,
      name,
      email,
      username,
      password,
      imapHost,
      imapPort,
      imapSecurity,
      smtpHost,
      smtpPort: smtpHost ? smtpPort : 0,
      smtpSecurity,
      smtpUsername,
      smtpPassword,
      status: 'active',
      lastValidated: new Date().toISOString(),
      lastError: '',
      createdAt: new Date().toISOString(),
    }
    await validateAccount(account, { smtp: Boolean(smtpHost) })
    await store.insert(account)
    await writeAudit(env, user.id, 'custom_mail.account.connect', account.id, ip, {
      accountName: name,
      email: maskedEmail(email),
      imapHost,
      smtpConfigured: Boolean(smtpHost),
    })
    return privateJson({ account: publicCustomMailAccount(account) }, 201)
  } catch (error) {
    return responseError(error)
  }
}

export async function renameCustomMailAccount(
  env: Env,
  user: SessionUser,
  accountId: string,
  request: Request,
  ip: string,
): Promise<Response> {
  try {
    requireCustomMailEnabled(env)
    const store = new CustomMailAccountStore(env, user.id)
    const account = await store.rename(accountId, nameField((await jsonBody(request)).name))
    await writeAudit(env, user.id, 'custom_mail.account.rename', accountId, ip, {
      accountName: account.name,
      email: maskedEmail(account.email),
    })
    return privateJson({ account })
  } catch (error) {
    return responseError(error)
  }
}

export async function updateCustomMailCredential(
  env: Env,
  user: SessionUser,
  accountId: string,
  request: Request,
  ip: string,
): Promise<Response> {
  try {
    requireCustomMailEnabled(env)
    const body = await jsonBody(request)
    const store = new CustomMailAccountStore(env, user.id)
    const account = await store.get(accountId)
    const password = body.password === undefined
      ? undefined : secretField(body.password, 'IMAP 密码或授权码')
    const smtpPassword = body.smtpPassword === undefined
      ? undefined : secretField(body.smtpPassword, 'SMTP 密码或授权码', true)
    if (password === undefined && smtpPassword === undefined) {
      throw new CustomMailStoreError(400, '请填写要更新的密码。')
    }
    await validateAccount({
      ...account,
      password: password ?? account.password,
      smtpPassword: smtpPassword ?? account.smtpPassword,
    }, { smtp: Boolean(account.smtpHost) && smtpPassword !== undefined })
    await store.replaceSecrets(accountId, { password, smtpPassword })
    await writeAudit(env, user.id, 'custom_mail.account.credential_update', accountId, ip, {
      accountName: account.name,
      email: maskedEmail(account.email),
    })
    const updated = await store.publicAccount(accountId)
    return privateJson({ account: updated })
  } catch (error) {
    return responseError(error)
  }
}

export async function verifyCustomMailAccount(
  env: Env,
  user: SessionUser,
  accountId: string,
  ip: string,
): Promise<Response> {
  try {
    requireCustomMailEnabled(env)
    const store = new CustomMailAccountStore(env, user.id)
    const account = await store.get(accountId)
    try {
      await validateAccount(account, { smtp: Boolean(account.smtpHost) })
      await store.recordValidation(accountId)
    } catch (error) {
      await store.recordValidation(
        accountId,
        error instanceof Error ? error.message : '验证失败。',
      ).catch(() => undefined)
      throw error
    }
    await writeAudit(env, user.id, 'custom_mail.account.verify', accountId, ip, {
      accountName: account.name,
      email: maskedEmail(account.email),
    })
    return privateJson({ ok: true, validatedAt: new Date().toISOString() })
  } catch (error) {
    return responseError(error)
  }
}

export async function deleteCustomMailAccount(
  env: Env,
  user: SessionUser,
  accountId: string,
  ip: string,
): Promise<Response> {
  try {
    requireCustomMailEnabled(env)
    const store = new CustomMailAccountStore(env, user.id)
    const account = await store.remove(accountId)
    await writeAudit(env, user.id, 'custom_mail.account.disconnect', accountId, ip, {
      accountName: account.name,
      email: maskedEmail(account.email),
    })
    return privateJson({ ok: true })
  } catch (error) {
    return responseError(error)
  }
}

export async function listCustomMailInbox(
  env: Env,
  user: SessionUser,
  accountId: string,
  request?: Request,
): Promise<Response> {
  let client: CustomMailImapClient | undefined
  try {
    requireCustomMailEnabled(env)
    const store = new CustomMailAccountStore(env, user.id)
    const account = await store.get(accountId)
    const query = searchQuery(request)
    const limit = inboxLimit(request)
    client = await imapClient(account)
    try {
      await client.open()
      const messages = await client.listInbox(limit, query)
      await store.recordValidation(accountId)
      return privateJson({ messages })
    } catch (error) {
      await store.recordValidation(
        accountId,
        error instanceof Error ? error.message : 'IMAP 读取失败。',
      ).catch(() => undefined)
      throw error
    }
  } catch (error) {
    return responseError(error)
  } finally {
    await client?.close()
  }
}

export async function getCustomMailMessage(
  env: Env,
  user: SessionUser,
  accountId: string,
  uid: string,
): Promise<Response> {
  let client: CustomMailImapClient | undefined
  try {
    requireCustomMailEnabled(env)
    if (!isCustomMailMessageUid(uid)) {
      throw new CustomMailStoreError(400, '邮件 UID 无效。')
    }
    const store = new CustomMailAccountStore(env, user.id)
    const account = await store.get(accountId)
    client = await imapClient(account)
    try {
      await client.open()
      return privateJson({ message: await client.getMessage(uid) })
    } catch (error) {
      await store.recordValidation(
        accountId,
        error instanceof Error ? error.message : 'IMAP 读取失败。',
      ).catch(() => undefined)
      throw error
    }
  } catch (error) {
    return responseError(error)
  } finally {
    await client?.close()
  }
}

type CustomSentRow = Pick<
  MessageRow,
  | 'id'
  | 'status'
  | 'sender_address'
  | 'recipients_json'
  | 'subject'
  | 'preview'
  | 'sent_at'
  | 'created_at'
  | 'body_key'
  | 'delivery_status'
  | 'processing_error'
>

function sentMessage(row: CustomSentRow, body?: StoredBody) {
  return {
    id: row.id,
    from: row.sender_address,
    to: safeJsonArray(row.recipients_json).join(', '),
    subject: row.subject,
    date: new Date((row.sent_at ?? row.created_at) * 1000).toISOString(),
    preview: row.preview,
    body: body?.text || '',
    html: body?.html || '',
    isRead: true,
    direction: 'outgoing' as const,
    status: row.status,
    deliveryStatus: row.delivery_status,
    processingError: row.processing_error || '',
  }
}

async function accountMailboxAddress(env: Env, userId: string, accountId: string): Promise<string> {
  const account = await new CustomMailAccountStore(env, userId).publicAccount(accountId)
  if (!account) throw new CustomMailStoreError(404, '自定义邮箱账号不存在。')
  return account.email
}

export async function listCustomMailSent(
  env: Env,
  user: SessionUser,
  accountId: string,
  request?: Request,
): Promise<Response> {
  try {
    requireCustomMailEnabled(env)
    const mailboxAddress = await accountMailboxAddress(env, user.id, accountId)
    const query = searchQuery(request)
    const pattern = query ? searchLikePattern(query) : ''
    const searchCondition = query ? `AND (
      EXISTS (
        SELECT 1 FROM message_search ms
         WHERE ms.message_id = m.id AND ms.content LIKE ? ESCAPE '\\'
      ) OR m.subject LIKE ? ESCAPE '\\'
        OR m.recipients_json LIKE ? ESCAPE '\\'
    )` : ''
    const bindings = query
      ? [mailboxAddress, user.id, pattern, pattern, pattern]
      : [mailboxAddress, user.id]
    const { results } = await env.DB.prepare(
      `SELECT m.id, m.status, m.sender_address, m.recipients_json, m.subject,
              m.preview, m.sent_at, m.created_at, m.body_key,
              m.delivery_status, m.processing_error
         FROM messages m
         JOIN mailboxes mb ON mb.address = m.mailbox_address
        WHERE m.mailbox_address = ? AND mb.user_id = ? AND mb.is_hidden = 1
          AND m.direction = 'outgoing' AND m.folder = 'sent'
          ${searchCondition}
        ORDER BY m.sent_at DESC, m.id DESC
        LIMIT 20`,
    ).bind(...bindings).all<CustomSentRow>()
    return privateJson({ messages: results.map((row) => sentMessage(row)) })
  } catch (error) {
    return responseError(error)
  }
}

export async function getCustomMailSentMessage(
  env: Env,
  user: SessionUser,
  accountId: string,
  messageId: string,
): Promise<Response> {
  try {
    requireCustomMailEnabled(env)
    if (!messageId || messageId.length > 100) {
      throw new CustomMailStoreError(400, '邮件 ID 无效。')
    }
    const mailboxAddress = await accountMailboxAddress(env, user.id, accountId)
    const row = await env.DB.prepare(
      `SELECT m.id, m.status, m.sender_address, m.recipients_json, m.subject,
              m.preview, m.sent_at, m.created_at, m.body_key,
              m.delivery_status, m.processing_error
         FROM messages m
         JOIN mailboxes mb ON mb.address = m.mailbox_address
        WHERE m.id = ? AND m.mailbox_address = ? AND mb.user_id = ?
          AND mb.is_hidden = 1 AND m.direction = 'outgoing' AND m.folder = 'sent'`,
    ).bind(messageId, mailboxAddress, user.id).first<CustomSentRow>()
    if (!row) throw new CustomMailStoreError(404, '已发送邮件不存在。')
    let body: StoredBody = { text: '', html: '' }
    if (row.body_key) {
      const object = await env.MAIL_BUCKET.get(row.body_key)
      if (object) body = await object.json<StoredBody>()
    }
    return privateJson({ message: sentMessage(row, body) })
  } catch (error) {
    return responseError(error)
  }
}

export async function sendCustomMailMessage(
  env: Env,
  user: SessionUser,
  accountId: string,
  request: Request,
  ip: string,
): Promise<Response> {
  try {
    requireCustomMailEnabled(env)
    if (user.role !== 'super_admin' && !user.canReply) {
      throw new CustomMailStoreError(403, '当前账户没有发信权限。')
    }
    const body = await jsonBody(request)
    const store = new CustomMailAccountStore(env, user.id)
    const account = await store.get(accountId)
    if (!account.smtpHost) {
      throw new CustomMailStoreError(409, '这个账号尚未配置 SMTP 发信服务器。')
    }
    const validated = validateNewMessage({
      mailboxAddress: account.email,
      to: typeof body.to === 'string' ? body.to : '',
      subject: typeof body.subject === 'string' ? body.subject : '',
      text: typeof body.text === 'string' ? body.text : '',
      idempotencyKey: typeof body.idempotencyKey === 'string' ? body.idempotencyKey : '',
    })
    if ('error' in validated) {
      throw new CustomMailStoreError(400, validated.error || '邮件内容无效。')
    }
    const mailbox = await env.DB.prepare(
      `SELECT 1 AS found FROM mailboxes
        WHERE address = ? AND user_id = ? AND is_active = 1 AND is_hidden = 1`,
    ).bind(account.email, user.id).first<{ found: number }>()
    if (!mailbox) {
      throw new CustomMailStoreError(409, '自定义邮箱发件通道尚未完成初始化。')
    }
    return sendOutboundMessage(env, user, {
      mailboxAddress: account.email,
      recipients: [validated.value.to],
      subject: validated.value.subject,
      text: validated.value.text,
      idempotencyKey: validated.value.idempotencyKey,
      auditAction: 'custom_mail.message.send',
      auditDetail: {
        accountId,
        accountName: account.name,
        recipient: maskedEmail(validated.value.to),
      },
      rateLimitMaximums: { dayLimit: 50 },
    }, ip)
  } catch (error) {
    return responseError(error)
  }
}

export type { PublicCustomMailAccount }
