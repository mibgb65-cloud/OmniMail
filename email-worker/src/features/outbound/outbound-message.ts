import { archiveSentAttachments, archiveSentMessage } from '../messages/mail-archive'
import { textPreview, textToHtml } from '../../app/handlers/mail'
import { messageSearchStatement } from '../../shared/mail/message-search'
import { claimOutboundSend } from './outbound-rate-limit'
import {
  DELIVERY_UNCERTAIN_PREFIX,
  OutboundDeliveryError,
  OutboundProviderAcceptedError,
} from './outbound-errors'
import { deliverWithResend, deliverWithSendflare } from './outbound-http-provider'
import { releaseStorage, reserveStorage } from '../messages/message-storage'
import {
  outboundProviderConfigError,
  outboundProviderForAddress,
  type OutboundProviderConfig,
} from './outbound-provider-config'
import { reconcileResendEvents } from './resend-webhook'
import { resendConfigForAddress } from './resend-config'
import type { Env, OutboundJob, SessionUser, StoredBody } from '../../app/types'

export type OutboundMessage = {
  mailboxAddress: string
  recipients: string[]
  subject: string
  text: string
  idempotencyKey: string
  inReplyTo?: string | null
  references?: string
  attachments?: OutboundAttachment[]
  attachmentUploads?: OutboundAttachmentUpload[]
  draftId?: string
  auditAction: 'message.reply' | 'message.send' | 'linuxdo_mail.message.send'
    | 'qq_mail.message.send' | 'custom_mail.message.send'
  auditDetail: Record<string, unknown>
  rateLimitMaximums?: { minuteLimit?: number; dayLimit?: number }
}

export type OutboundAttachment = {
  id: string
  filename: string
  contentType: string
  size: number
  r2Key: string
}

export type OutboundAttachmentUpload = Omit<OutboundAttachment, 'r2Key'> & {
  body: Blob
}

function json(body: unknown, status = 200): Response {
  return Response.json(body, { status })
}

function auditOutboundStatement(
  env: Env,
  userId: string,
  outboundId: string,
  input: OutboundMessage,
  ip: string,
): D1PreparedStatement {
  return env.DB.prepare(
    `INSERT INTO audit_logs (user_id, action, target_id, ip, detail_json)
     VALUES (?, ?, ?, ?, ?)`,
  ).bind(
    userId,
    input.auditAction,
    outboundId,
    ip,
    JSON.stringify(input.auditDetail),
  )
}

function messageResult(row: {
  id: string
  status: string
  provider_id: string | null
}) {
  return {
    id: row.id,
    status: row.status,
    providerId: row.provider_id || undefined,
  }
}

export {
  DELIVERY_UNCERTAIN_PREFIX,
  OutboundDeliveryError,
  OutboundProviderAcceptedError,
} from './outbound-errors'

export function scopedIdempotencyKey(userId: string, key: string): string {
  return `${userId}:${key}`
}

export function arrayBufferToBase64(value: ArrayBuffer): string {
  const bytes = new Uint8Array(value)
  let binary = ''
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000))
  }
  return btoa(binary)
}

async function queueOutbound(
  env: Env,
  messageId: string,
  userId: string,
  input: OutboundMessage,
  ip: string,
): Promise<void> {
  await env.MAIL_QUEUE.send({
    kind: 'outbound',
    messageId,
    userId,
    ip,
    auditAction: input.auditAction,
    auditDetail: input.auditDetail,
  })
}

export async function requeueFailedOutbound(
  env: Env,
  messageId: string,
  userId: string,
  ip: string,
  auditAction: OutboundJob['auditAction'],
  auditDetail: Record<string, unknown>,
): Promise<Response> {
  const claimed = await env.DB.prepare(
      `UPDATE messages
        SET status = 'processing', processing_error = NULL, updated_at = unixepoch()
      WHERE id = ? AND status = 'failed'
        AND (processing_error IS NULL OR processing_error NOT LIKE ?)
        AND EXISTS (SELECT 1 FROM mailboxes mb WHERE mb.address = messages.mailbox_address
          AND mb.user_id = ? AND mb.archive_of IS NULL AND mb.cleanup_job_id IS NULL AND mb.is_active = 1
          AND (mb.expires_at IS NULL OR mb.expires_at > unixepoch()))`,
  ).bind(messageId, `${DELIVERY_UNCERTAIN_PREFIX}%`, userId).run()
  if (!claimed.meta.changes) {
    return json({ error: '邮件已被其他请求重试，或其投递结果不确定，不能自动重发。' }, 409)
  }
  try {
    await env.MAIL_QUEUE.send({
      kind: 'outbound',
      messageId,
      userId,
      ip,
      auditAction,
      auditDetail,
    })
    return json({ message: { id: messageId, status: 'processing' } }, 202)
  } catch (error) {
    const detail = error instanceof Error ? error.message : 'Unable to queue outbound message'
    await env.DB.prepare(
      `UPDATE messages SET status = 'failed', processing_error = ?,
          last_failed_at = unixepoch(), updated_at = unixepoch() WHERE id = ?`,
    ).bind(detail.slice(0, 500), messageId).run()
    return json({ error: '发送任务暂时无法入队，请稍后重试。' }, 503)
  }
}

export async function sendOutboundMessage(
  env: Env,
  user: SessionUser,
  input: OutboundMessage,
  ip: string,
): Promise<Response> {
  const storedIdempotencyKey = scopedIdempotencyKey(user.id, input.idempotencyKey)
  const existing = await env.DB.prepare(
    `SELECT id, status, provider_id, body_key FROM messages
      WHERE client_request_id IN (?, ?) AND mailbox_address = ?
        AND EXISTS (SELECT 1 FROM mailboxes WHERE address = messages.mailbox_address AND user_id = ?)`,
  ).bind(storedIdempotencyKey, input.idempotencyKey, input.mailboxAddress, user.id).first<{
    id: string
    status: string
    provider_id: string | null
    body_key: string | null
  }>()
  if (existing) {
    if (existing.status === 'failed' && existing.body_key) {
      return requeueFailedOutbound(
        env,
        existing.id,
        user.id,
        ip,
        input.auditAction,
        input.auditDetail,
      )
    }
    return json(
      { message: messageResult(existing) },
      existing.status === 'sent' ? 200 : 202,
    )
  }

  const rateLimit = await claimOutboundSend(
    env.DB,
    user.id,
    undefined,
    input.rateLimitMaximums,
  )
  if (!rateLimit.allowed) {
    return Response.json(
      { error: '发信过于频繁，请稍后再试。' },
      {
        status: 429,
        headers: { 'Retry-After': String(rateLimit.retryAfter) },
      },
    )
  }

  const outboundId = crypto.randomUUID()
  const bodyKey = `bodies/${outboundId}.json`
  const storedBody = JSON.stringify({
    text: input.text,
    html: textToHtml(input.text),
  } satisfies StoredBody)
  const bodyBytes = new TextEncoder().encode(storedBody).byteLength
  const attachmentUploads = input.attachmentUploads ?? []
  const uploadedAttachments: OutboundAttachment[] = attachmentUploads.map((attachment) => ({
    id: attachment.id,
    filename: attachment.filename,
    contentType: attachment.contentType,
    size: attachment.size,
    r2Key: `attachments/${outboundId}/${attachment.id}`,
  }))
  const attachments = [...(input.attachments ?? []), ...uploadedAttachments]
  const attachmentBytes = attachments.reduce((total, attachment) => total + attachment.size, 0)
  const quotaBytes = bodyBytes + attachmentBytes
  const reserveBytes = input.draftId ? bodyBytes : quotaBytes
  if (!await reserveStorage(env.DB, user.id, reserveBytes)) {
    return json({ error: '邮箱存储空间已满，请清理邮件后重试。' }, 409)
  }
  const now = Math.floor(Date.now() / 1000)

  const writtenKeys: string[] = []
  try {
    await env.MAIL_BUCKET.put(bodyKey, storedBody, {
      httpMetadata: { contentType: 'application/json; charset=utf-8' },
    })
    writtenKeys.push(bodyKey)
    for (const [index, attachment] of attachmentUploads.entries()) {
      const stored = uploadedAttachments[index]
      await env.MAIL_BUCKET.put(stored.r2Key, attachment.body, {
        httpMetadata: { contentType: attachment.contentType },
        customMetadata: {
          filename: attachment.filename,
          userId: user.id,
          messageId: outboundId,
        },
      })
      writtenKeys.push(stored.r2Key)
    }
  } catch (error) {
    const detail = error instanceof Error ? error.message : 'Unable to store outbound message'
    if (writtenKeys.length) await env.MAIL_BUCKET.delete(writtenKeys).catch(() => undefined)
    await releaseStorage(env.DB, user.id, reserveBytes)
    return json({ error: `保存发件失败：${detail}` }, 502)
  }

  const statements: D1PreparedStatement[] = [
    env.DB.prepare(
      `INSERT INTO messages (
        id, mailbox_address, direction, status, folder, in_reply_to, references_header,
        sender_name, sender_address, recipients_json, subject, preview, sent_at,
        body_key, size, quota_bytes, stored_bytes, attachment_count, has_html, is_read,
        client_request_id, delivery_status
      ) VALUES (?, (SELECT address FROM mailboxes WHERE address = ? AND user_id = ? AND is_active = 1
        AND archive_of IS NULL AND cleanup_job_id IS NULL AND (expires_at IS NULL OR expires_at > unixepoch())),
        'outgoing', 'processing', 'sent', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 1, ?, 'queued')`,
    ).bind(
      outboundId,
      input.mailboxAddress,
      user.id,
      input.inReplyTo || null,
      input.references || null,
      user.displayName,
      input.mailboxAddress,
      JSON.stringify(input.recipients),
      input.subject,
      textPreview(input.text),
      now,
      bodyKey,
      quotaBytes,
      quotaBytes,
      quotaBytes,
      attachments.length,
      storedIdempotencyKey,
    ),
    ...attachments.map((attachment) => env.DB.prepare(
      `INSERT INTO attachments (
         id, message_id, filename, content_type, size, r2_key, disposition
       ) VALUES (?, ?, ?, ?, ?, ?, 'attachment')`,
    ).bind(
      attachment.id,
      outboundId,
      attachment.filename,
      attachment.contentType,
      attachment.size,
      attachment.r2Key,
    )),
    messageSearchStatement(env.DB, outboundId, {
      subject: input.subject,
      sender: input.mailboxAddress,
      recipients: input.recipients,
      body: input.text,
    }),
  ]
  if (input.draftId) {
    statements.push(
      env.DB.prepare('DELETE FROM mail_draft_attachments WHERE draft_id = ?')
        .bind(input.draftId),
      env.DB.prepare('DELETE FROM mail_drafts WHERE id = ?')
        .bind(input.draftId),
    )
  }
  try {
    await env.DB.batch(statements)
  } catch {
    const duplicate = await env.DB.prepare(
      `SELECT id, status, provider_id FROM messages
        WHERE client_request_id IN (?, ?) AND mailbox_address = ?
          AND EXISTS (SELECT 1 FROM mailboxes WHERE address = messages.mailbox_address AND user_id = ?)`,
    ).bind(storedIdempotencyKey, input.idempotencyKey, input.mailboxAddress, user.id).first<{
      id: string
      status: string
      provider_id: string | null
    }>()
    await env.MAIL_BUCKET.delete(writtenKeys).catch((error) => {
      console.error('Unable to remove unused outbound body', error)
    })
    await releaseStorage(env.DB, user.id, reserveBytes)
    if (duplicate) return json({ message: messageResult(duplicate) })
    return json({ error: '无法创建待发送邮件。' }, 409)
  }

  try {
    await archiveSentMessage(env, outboundId, storedBody, now)
    await archiveSentAttachments(env, outboundId, attachments, now)
  } catch (error) {
    console.error('Unable to archive outbound message', error)
  }

  try {
    await queueOutbound(env, outboundId, user.id, input, ip)
    return json({ message: { id: outboundId, status: 'processing' } }, 202)
  } catch (error) {
    const detail = error instanceof Error ? error.message : 'Unable to queue outbound message'
    await env.DB.prepare(
      `UPDATE messages
          SET status = 'failed', processing_error = ?, last_failed_at = unixepoch(),
              updated_at = unixepoch()
        WHERE id = ?`,
    ).bind(detail.slice(0, 500), outboundId).run()
    return json({ error: '发送任务暂时无法入队，请稍后重试。' }, 503)
  }
}

type OutboundRecord = {
  id: string
  status: string
  mailbox_address: string
  sender_name: string | null
  recipients_json: string
  subject: string
  body_key: string | null
  in_reply_to: string | null
  references_header: string | null
  client_request_id: string | null
  domain_is_active: number
  mailbox_is_hidden: number
  mailbox_unavailable: number
  linux_do_mail_account: number
  qq_mail_account: number
  custom_mail_account: number
}

type ExternalAccountDelivery = {
  userId: string
  mailboxAddress: string
  recipients: string[]
  subject: string
  text: string
  html: string
  attachments: Array<{ filename: string; contentType: string; content: string }>
  inReplyTo?: string
  references?: string
}

// 外部邮箱账号（QQ / 自定义 / Linux DO）各自通过专属 SMTP 发出，且只支持单个收件人。
async function deliverWithExternalAccount(
  env: Env,
  kind: 'qq' | 'custom' | 'linuxdo',
  delivery: ExternalAccountDelivery,
): Promise<string> {
  const { recipients, ...message } = delivery
  if (recipients.length !== 1) {
    const label = kind === 'qq' ? 'QQ Mail' : kind === 'custom' ? 'Custom Mail' : 'Linux DO Mail'
    throw new OutboundDeliveryError(`${label} requires exactly one recipient`, false)
  }
  const single = { ...message, recipient: recipients[0] }
  try {
    if (kind === 'qq') {
      const { deliverWithQqMail } = await import('../qq-mail/qq-mail-outbound-provider')
      return await deliverWithQqMail(env, single)
    }
    if (kind === 'custom') {
      const { deliverWithCustomMail } = await import('../custom-mail/custom-mail-outbound-provider')
      return await deliverWithCustomMail(env, single)
    }
    const { deliverWithLinuxDoMail } = await import('../linux-do-mail/linux-do-mail-outbound-provider')
    return await deliverWithLinuxDoMail(env, {
      userId: single.userId,
      mailboxAddress: single.mailboxAddress,
      recipient: single.recipient,
      subject: single.subject,
      text: single.text,
      html: single.html,
      attachments: single.attachments,
    })
  } catch (error) {
    if (error instanceof Error && 'deliveryUncertain' in error && 'retryable' in error) {
      const failure = error as Error & { deliveryUncertain: boolean; retryable: boolean }
      throw new OutboundDeliveryError(
        failure.deliveryUncertain ? `${DELIVERY_UNCERTAIN_PREFIX}${failure.message}` : failure.message,
        failure.retryable,
        failure.deliveryUncertain,
      )
    }
    throw error
  }
}

export async function deliverOutboundMessage(env: Env, job: OutboundJob): Promise<void> {
  const record = await env.DB.prepare(
    `SELECT id, status, mailbox_address, sender_name, recipients_json, subject,
            body_key, in_reply_to, references_header, client_request_id,
            mb.is_hidden AS mailbox_is_hidden, mb.cleanup_job_id,
            (mb.is_active = 0 OR mb.archive_of IS NOT NULL OR
             (mb.expires_at IS NOT NULL AND mb.expires_at <= unixepoch())) AS mailbox_unavailable,
            EXISTS (
              SELECT 1 FROM linux_do_mail_accounts la
               WHERE la.username = messages.mailbox_address AND la.user_id = mb.user_id
            ) AS linux_do_mail_account,
            EXISTS (
              SELECT 1 FROM qq_mail_identities qi
              JOIN qq_mail_accounts qa ON qa.id = qi.account_id
               WHERE qi.email = messages.mailbox_address AND qa.user_id = mb.user_id
            ) AS qq_mail_account,
            EXISTS (
              SELECT 1 FROM custom_mail_accounts ca
               WHERE ca.email = messages.mailbox_address AND ca.user_id = mb.user_id
                 AND ca.smtp_host != ''
            ) AS custom_mail_account,
            EXISTS (
              SELECT 1 FROM domains d
               WHERE d.name = LOWER(SUBSTR(messages.mailbox_address,
                 INSTR(messages.mailbox_address, '@') + 1))
                 AND d.is_active = 1
            ) AS domain_is_active
       FROM messages
       JOIN mailboxes mb ON mb.address = messages.mailbox_address
       WHERE id = ? AND direction = 'outgoing' AND mb.user_id = ?`,
  ).bind(job.messageId, job.userId).first<OutboundRecord & { cleanup_job_id?: string }>()
  if (record?.cleanup_job_id) return
  if (!record || record.status === 'sent') return
  if (record.mailbox_unavailable) throw new OutboundDeliveryError('Outbound mailbox is unavailable', false)
  const isLinuxDoMail = Boolean(record.mailbox_is_hidden && record.linux_do_mail_account)
  const isQqMail = Boolean(record.mailbox_is_hidden && record.qq_mail_account)
  const isCustomMail = Boolean(record.mailbox_is_hidden && record.custom_mail_account)
  if (record.mailbox_is_hidden && !isLinuxDoMail && !isQqMail && !isCustomMail) {
    throw new OutboundDeliveryError('External mailbox account is disconnected', false)
  }
  if (!record.mailbox_is_hidden && !record.domain_is_active) {
    throw new OutboundDeliveryError('Outbound mailbox domain is disabled', false)
  }
  let provider: OutboundProviderConfig | undefined
  if (!record.mailbox_is_hidden) {
    const configError = outboundProviderConfigError(env)
    if (configError) throw new OutboundDeliveryError(configError, false)
    provider = outboundProviderForAddress(env, record.mailbox_address) || undefined
    if (!provider) {
      throw new OutboundDeliveryError('No outbound provider is configured for the domain', false)
    }
  }
  if (!record.body_key || !record.client_request_id) {
    throw new OutboundDeliveryError('Outbound message body is missing', false)
  }
  const stored = await env.MAIL_BUCKET.get(record.body_key)
  if (!stored) throw new OutboundDeliveryError('Outbound message body object is missing', false)
  let body: StoredBody
  let recipients: unknown
  try {
    body = await stored.json<StoredBody>()
    recipients = JSON.parse(record.recipients_json) as unknown
  } catch {
    throw new OutboundDeliveryError('Outbound message data is invalid', false)
  }
  if (!Array.isArray(recipients) || !recipients.every((value) => typeof value === 'string')) {
    throw new OutboundDeliveryError('Outbound recipients are invalid', false)
  }
  const { results: attachmentRows } = await env.DB.prepare(
    `SELECT filename, content_type, r2_key FROM attachments
      WHERE message_id = ? ORDER BY id`,
  ).bind(record.id).all<{ filename: string; content_type: string; r2_key: string }>()
  if (provider?.provider === 'sendflare' && attachmentRows.length) {
    const resendFallback = resendConfigForAddress(env, record.mailbox_address)
    if (!resendFallback) {
      throw new OutboundDeliveryError(
        'SendFlare does not support attachments; configure Resend as a fallback for this domain',
        false,
      )
    }
    provider = { provider: 'resend', ...resendFallback }
  }
  const attachments = await Promise.all(attachmentRows.map(async (attachment) => {
    const object = await env.MAIL_BUCKET.get(attachment.r2_key)
    if (!object) {
      throw new OutboundDeliveryError(
        `Outbound attachment is missing: ${attachment.filename}`,
        false,
      )
    }
    return {
      filename: attachment.filename,
      contentType: attachment.content_type,
      content: arrayBufferToBase64(await object.arrayBuffer()),
    }
  }))
  const from = provider?.from
    || `${(record.sender_name || record.mailbox_address).replace(/[\r\n<>"]/g, '')} <${record.mailbox_address}>`
  const headers: Record<string, string> = {}
  if (record.in_reply_to) headers['In-Reply-To'] = record.in_reply_to
  if (record.references_header) headers.References = record.references_header
  const payload = {
    from, to: recipients, replyTo: record.mailbox_address,
    subject: record.subject, text: body.text, html: body.html,
    idempotencyKey: record.client_request_id, headers, attachments,
  }
  let providerId = ''
  const external = isQqMail ? 'qq' : isCustomMail ? 'custom' : isLinuxDoMail ? 'linuxdo' : ''
  if (external) {
    providerId = await deliverWithExternalAccount(env, external, {
      userId: job.userId,
      mailboxAddress: record.mailbox_address,
      recipients,
      subject: payload.subject,
      text: payload.text,
      html: payload.html,
      attachments,
      inReplyTo: record.in_reply_to || undefined,
      references: record.references_header || undefined,
    })
  } else if (provider?.provider === 'sendflare') {
    providerId = await deliverWithSendflare(provider, payload)
  } else if (provider) {
    providerId = await deliverWithResend(provider, payload)
  }
  try {
    await env.DB.prepare(
      `UPDATE messages
        SET status = 'sent', provider_id = ?, delivery_status = 'sent',
            processing_error = NULL, updated_at = unixepoch()
      WHERE id = ?`,
    ).bind(providerId, record.id).run()
  } catch (error) {
    if (isLinuxDoMail || isQqMail || provider?.provider === 'sendflare') {
      throw new OutboundProviderAcceptedError(providerId, error)
    }
    throw error
  }
  try {
    await auditOutboundStatement(env, job.userId, record.id, {
      mailboxAddress: record.mailbox_address,
      recipients,
      subject: record.subject,
      text: body.text,
      idempotencyKey: record.client_request_id,
      inReplyTo: record.in_reply_to,
      references: record.references_header || undefined,
      auditAction: job.auditAction,
      auditDetail: job.auditDetail,
    }, job.ip).run()
  } catch (error) {
    console.error('Unable to write outbound delivery audit', error)
  }
  if (provider?.provider === 'resend') {
    try {
      await reconcileResendEvents(env, providerId, record.id)
    } catch (error) {
      console.error('Unable to reconcile Resend delivery events', error)
    }
  }
}
