import { CustomMailAccountStore } from './custom-mail-store'
import { CustomMailSmtpClient, CustomMailSmtpError } from './custom-mail-smtp'
import type { SmtpAttachment } from '../../shared/mail/smtp-client'
import type { Env } from '../../app/types'

export class CustomMailOutboundError extends Error {
  constructor(
    message: string,
    readonly retryable: boolean,
    readonly deliveryUncertain = false,
  ) {
    super(message)
    this.name = 'CustomMailOutboundError'
  }
}

async function recordSmtpResult(
  env: Env,
  userId: string,
  accountId: string,
  error?: CustomMailSmtpError,
): Promise<void> {
  const now = new Date().toISOString()
  await env.DB.prepare(
    `UPDATE custom_mail_accounts SET status = ?, last_error = ?, updated_at = ?
      WHERE id = ? AND user_id = ?`,
  ).bind(
    error ? 'error' : 'active',
    error ? error.message.slice(0, 300) : '',
    now,
    accountId,
    userId,
  ).run().catch(() => undefined)
}

export async function deliverWithCustomMail(
  env: Env,
  input: {
    userId: string
    mailboxAddress: string
    recipient: string
    subject: string
    text: string
    html: string
    attachments: SmtpAttachment[]
    inReplyTo?: string
    references?: string
  },
): Promise<string> {
  const store = new CustomMailAccountStore(env, input.userId)
  const accounts = await store.list()
  const matched = accounts.find((account) => account.email === input.mailboxAddress)
  if (!matched) throw new CustomMailOutboundError('Custom Mail account is disconnected', false)
  const account = await store.get(matched.id)
  if (!account.smtpHost) {
    throw new CustomMailOutboundError('Custom Mail SMTP is not configured', false)
  }
  const client = new CustomMailSmtpClient(account)
  try {
    await client.open()
    const providerId = await client.send({
      to: input.recipient,
      subject: input.subject,
      text: input.text,
      html: input.html,
      attachments: input.attachments,
      inReplyTo: input.inReplyTo,
      references: input.references,
    })
    await recordSmtpResult(env, input.userId, account.id)
    return providerId
  } catch (error) {
    if (error instanceof CustomMailSmtpError) {
      await recordSmtpResult(env, input.userId, account.id, error)
      throw new CustomMailOutboundError(error.message, error.retryable, error.deliveryUncertain)
    }
    throw error
  } finally {
    await client.close()
  }
}
