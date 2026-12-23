import { ImapConnection, quoteImapValue } from '../../platform/imap/imap-connection'
import { ImapConnectionError } from '../../platform/imap/imap-errors'
import { iCloudImapMessageIsRead } from '../icloud/icloud-imap-flags'
import { parseICloudMessage } from '../icloud/icloud-message-parser'
import type { CustomMailAccount, CustomMailMessage } from './custom-mail-types'
import { isCustomMailMessageUid } from './custom-mail-types'

const LIST_MESSAGE_BYTES = 65_536
const DETAIL_MESSAGE_BYTES = 524_288
const READ_STATE_TIMEOUT_MS = 5_000

export { ImapConnectionError as CustomMailRemoteError }

function customMailSearchCriteria(query: string): string {
  const value = query.trim()
  return value ? `TEXT ${quoteImapValue(value)}` : 'ALL'
}

export function customMailSearchCommand(query: string): string {
  return `UID SEARCH${/[^\x00-\x7f]/.test(query) ? ' CHARSET UTF-8' : ''} ${
    customMailSearchCriteria(query)
  }`
}

export class CustomMailImapClient {
  private readonly connection: ImapConnection

  constructor(private readonly account: Pick<CustomMailAccount,
    'imapHost' | 'imapPort' | 'imapSecurity' | 'username' | 'password'>) {
    this.connection = new ImapConnection(
      account.imapHost,
      account.imapPort,
      '自定义邮箱 IMAP',
      '邮箱用户名和密码',
      DETAIL_MESSAGE_BYTES,
      account.imapSecurity,
    )
  }

  async open(): Promise<void> {
    await this.connection.open(this.account.username, this.account.password)
  }

  async close(): Promise<void> {
    await this.connection.close()
  }

  async test(): Promise<void> {
    await this.connection.command('EXAMINE INBOX')
  }

  async listInbox(limit = 20, query = ''): Promise<CustomMailMessage[]> {
    await this.connection.command('EXAMINE INBOX')
    const search = await this.connection.command(customMailSearchCommand(query))
    const line = search.lines.find((item) => item.startsWith('* SEARCH'))
    const uids = line
      ? line.slice(8).trim().split(/\s+/).filter(Boolean).map(Number)
        .filter((value) => Number.isSafeInteger(value) && value > 0)
      : []
    const selected = uids.slice(-Math.max(1, Math.min(50, limit)))
    if (!selected.length) return []
    const result = await this.connection.command(
      `UID FETCH ${selected.join(',')} (UID FLAGS BODY.PEEK[]<0.${LIST_MESSAGE_BYTES}>)`,
    )
    const messages = await Promise.all(result.literals.map(({ line: fetchLine, data }) => (
      parseICloudMessage(
        data,
        fetchLine.match(/\bUID (\d+)\b/i)?.[1] || '',
        false,
        iCloudImapMessageIsRead(fetchLine),
      )
    )))
    return messages.sort((left, right) => Number(right.id) - Number(left.id))
  }

  async getMessage(uid: string): Promise<CustomMailMessage> {
    if (!isCustomMailMessageUid(uid)) {
      throw new ImapConnectionError(400, '邮件 UID 无效。', true)
    }
    await this.connection.command('SELECT INBOX')
    const result = await this.connection.command(
      `UID FETCH ${uid} (UID FLAGS BODY.PEEK[]<0.${DETAIL_MESSAGE_BYTES}>)`,
    )
    const literal = result.literals.find(({ line }) => (
      new RegExp(`\\bUID ${uid}\\b`, 'i').test(line)
    ))
    if (!literal) throw new ImapConnectionError(404, '邮件不存在或已被移动。', true)
    const message = await parseICloudMessage(
      literal.data,
      uid,
      true,
      iCloudImapMessageIsRead(literal.line),
    )
    if (!message.isRead) {
      try {
        await this.connection.command(
          `UID STORE ${uid} +FLAGS.SILENT (\\Seen)`,
          502,
          READ_STATE_TIMEOUT_MS,
        )
        message.isRead = true
      } catch (error) {
        // 已读写入失败不应阻断正文，也不能让客户端误以为服务器已同步成功。
        console.error('自定义邮箱已读状态同步失败', {
          type: error instanceof Error ? error.name : typeof error,
          status: error instanceof ImapConnectionError ? error.status : undefined,
        })
      }
    }
    return message
  }
}
