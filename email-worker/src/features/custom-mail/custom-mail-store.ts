import {
  decryptCustomMailCredential,
  encryptCustomMailCredential,
  customMailCredentialsReady,
} from './custom-mail-credentials'
import type {
  CustomMailAccount,
  CustomMailAccountRow,
  PublicCustomMailAccount,
} from './custom-mail-types'
import type { Env } from '../../app/types'

export class CustomMailStoreError extends Error {
  constructor(readonly status: number, message: string) {
    super(message)
  }
}

function publicRow(row: Omit<CustomMailAccountRow, 'user_id' | 'password_cipher' | 'smtp_password_cipher'> & {
  hasPassword: boolean
  hasSmtpPassword: boolean
}): PublicCustomMailAccount {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    username: row.username,
    imapHost: row.imap_host,
    imapPort: row.imap_port,
    imapSecurity: row.imap_security,
    smtpHost: row.smtp_host,
    smtpPort: row.smtp_port,
    smtpSecurity: row.smtp_security,
    smtpUsername: row.smtp_username,
    hasPassword: row.hasPassword,
    hasSmtpPassword: row.hasSmtpPassword,
    status: row.status,
    lastValidated: row.last_validated,
    lastError: row.last_error,
    createdAt: row.created_at,
  }
}

export function publicCustomMailAccount(account: CustomMailAccount): PublicCustomMailAccount {
  return {
    id: account.id,
    name: account.name,
    email: account.email,
    username: account.username,
    imapHost: account.imapHost,
    imapPort: account.imapPort,
    imapSecurity: account.imapSecurity,
    smtpHost: account.smtpHost,
    smtpPort: account.smtpPort,
    smtpSecurity: account.smtpSecurity,
    smtpUsername: account.smtpUsername,
    hasPassword: true,
    hasSmtpPassword: Boolean(account.smtpPassword),
    status: account.status,
    lastValidated: account.lastValidated,
    lastError: account.lastError,
    createdAt: account.createdAt,
  }
}

const PUBLIC_COLUMNS = `id, name, email, username, imap_host, imap_port, imap_security,
  smtp_host, smtp_port, smtp_security, smtp_username, status, last_validated,
  last_error, created_at, (password_cipher != '') AS hasPassword,
  (smtp_password_cipher != '') AS hasSmtpPassword`

export class CustomMailAccountStore {
  constructor(
    private readonly env: Env,
    private readonly userId: string,
  ) {
    if (!customMailCredentialsReady(env)) {
      throw new CustomMailStoreError(
        503,
        '自定义邮箱功能尚未配置 MAIL_CREDENTIALS_KEY 或 CUSTOM_MAIL_CREDENTIALS_KEY。',
      )
    }
  }

  private passwordContext(accountId: string, kind: 'imap' | 'smtp'): string {
    return `${this.userId}:${accountId}:${kind}-password`
  }

  async list(): Promise<PublicCustomMailAccount[]> {
    const { results } = await this.env.DB.prepare(
      `SELECT ${PUBLIC_COLUMNS} FROM custom_mail_accounts
        WHERE user_id = ? ORDER BY created_at, id`,
    ).bind(this.userId).all<Parameters<typeof publicRow>[0]>()
    return (results || []).map(publicRow)
  }

  async publicAccount(accountId: string): Promise<PublicCustomMailAccount | null> {
    const row = await this.env.DB.prepare(
      `SELECT ${PUBLIC_COLUMNS} FROM custom_mail_accounts
        WHERE id = ? AND user_id = ? LIMIT 1`,
    ).bind(accountId, this.userId).first<Parameters<typeof publicRow>[0]>()
    return row ? publicRow(row) : null
  }

  async get(accountId: string): Promise<CustomMailAccount> {
    const row = await this.env.DB.prepare(
      'SELECT * FROM custom_mail_accounts WHERE id = ? AND user_id = ? LIMIT 1',
    ).bind(accountId, this.userId).first<CustomMailAccountRow>()
    if (!row) throw new CustomMailStoreError(404, '自定义邮箱账号不存在。')
    let password = ''
    let smtpPassword = ''
    try {
      password = await decryptCustomMailCredential(
        this.env, row.password_cipher, this.passwordContext(row.id, 'imap'),
      )
      smtpPassword = await decryptCustomMailCredential(
        this.env, row.smtp_password_cipher, this.passwordContext(row.id, 'smtp'),
      )
    } catch {
      throw new CustomMailStoreError(500, '自定义邮箱凭据已损坏。')
    }
    return {
      id: row.id,
      userId: row.user_id,
      name: row.name,
      email: row.email,
      username: row.username,
      password,
      imapHost: row.imap_host,
      imapPort: row.imap_port,
      imapSecurity: row.imap_security,
      smtpHost: row.smtp_host,
      smtpPort: row.smtp_port,
      smtpSecurity: row.smtp_security,
      smtpUsername: row.smtp_username,
      smtpPassword,
      status: row.status,
      lastValidated: row.last_validated,
      lastError: row.last_error,
      createdAt: row.created_at,
    }
  }

  async insert(account: CustomMailAccount): Promise<void> {
    const passwordCipher = await encryptCustomMailCredential(
      this.env, account.password, this.passwordContext(account.id, 'imap'),
    )
    const smtpPasswordCipher = await encryptCustomMailCredential(
      this.env, account.smtpPassword, this.passwordContext(account.id, 'smtp'),
    )
    const mailbox = await this.env.DB.prepare(
      'SELECT user_id, is_hidden FROM mailboxes WHERE address = ? LIMIT 1',
    ).bind(account.email).first<{ user_id: string; is_hidden: number }>()
    if (mailbox && (mailbox.user_id !== this.userId || !mailbox.is_hidden)) {
      throw new CustomMailStoreError(409, '这个邮箱地址已被其他账户使用。')
    }
    try {
      const accountStatement = this.env.DB.prepare(
        `INSERT INTO custom_mail_accounts (
          id, user_id, name, email, username, password_cipher,
          imap_host, imap_port, imap_security,
          smtp_host, smtp_port, smtp_security, smtp_username, smtp_password_cipher,
          status, last_validated, last_error, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(
        account.id,
        this.userId,
        account.name,
        account.email,
        account.username,
        passwordCipher,
        account.imapHost,
        account.imapPort,
        account.imapSecurity,
        account.smtpHost,
        account.smtpPort,
        account.smtpSecurity,
        account.smtpUsername,
        smtpPasswordCipher,
        account.status,
        account.lastValidated,
        account.lastError,
        account.createdAt,
        account.createdAt,
      )
      const mailboxStatement = mailbox
        ? this.env.DB.prepare(
          `UPDATE mailboxes SET is_active = 1
           WHERE address = ? AND user_id = ? AND is_hidden = 1`,
        ).bind(account.email, this.userId)
        : this.env.DB.prepare(
          `INSERT INTO mailboxes (
            address, user_id, is_primary, is_active, created_at, is_hidden
          ) VALUES (?, ?, 0, 1, unixepoch(), 1)`,
        ).bind(account.email, this.userId)
      await this.env.DB.batch([accountStatement, mailboxStatement])
    } catch (error) {
      if (error instanceof Error && /UNIQUE|constraint/i.test(error.message)) {
        throw new CustomMailStoreError(409, '这个邮箱地址已经添加过了。')
      }
      throw error
    }
  }

  async rename(accountId: string, name: string): Promise<PublicCustomMailAccount> {
    const result = await this.env.DB.prepare(
      'UPDATE custom_mail_accounts SET name = ?, updated_at = ? WHERE id = ? AND user_id = ?',
    ).bind(name, new Date().toISOString(), accountId, this.userId).run()
    if (!result.meta.changes) throw new CustomMailStoreError(404, '自定义邮箱账号不存在。')
    const account = await this.publicAccount(accountId)
    if (!account) throw new CustomMailStoreError(404, '自定义邮箱账号不存在。')
    return account
  }

  async replaceSecrets(
    accountId: string,
    input: { password?: string; smtpPassword?: string },
  ): Promise<void> {
    const account = await this.get(accountId)
    const now = new Date().toISOString()
    const statements = []
    if (input.password !== undefined) {
      const cipher = await encryptCustomMailCredential(
        this.env, input.password, this.passwordContext(accountId, 'imap'),
      )
      statements.push(this.env.DB.prepare(
        `UPDATE custom_mail_accounts SET password_cipher = ?, status = 'active',
         last_error = '', updated_at = ? WHERE id = ? AND user_id = ?`,
      ).bind(cipher, now, accountId, this.userId))
    }
    if (input.smtpPassword !== undefined) {
      const cipher = await encryptCustomMailCredential(
        this.env, input.smtpPassword, this.passwordContext(accountId, 'smtp'),
      )
      statements.push(this.env.DB.prepare(
        `UPDATE custom_mail_accounts SET smtp_password_cipher = ?, updated_at = ?
         WHERE id = ? AND user_id = ?`,
      ).bind(cipher, now, accountId, this.userId))
    }
    if (!statements.length) return
    void account
    const results = await this.env.DB.batch(statements)
    if (!results.some((result) => result.meta.changes)) {
      throw new CustomMailStoreError(404, '自定义邮箱账号不存在。')
    }
  }

  async remove(accountId: string): Promise<PublicCustomMailAccount> {
    const account = await this.publicAccount(accountId)
    if (!account) throw new CustomMailStoreError(404, '自定义邮箱账号不存在。')
    await this.env.DB.batch([
      this.env.DB.prepare(
        `UPDATE mailboxes SET is_active = 0
          WHERE address = ? AND user_id = ? AND is_hidden = 1`,
      ).bind(account.email, this.userId),
      this.env.DB.prepare(
        'DELETE FROM custom_mail_accounts WHERE id = ? AND user_id = ?',
      ).bind(accountId, this.userId),
    ])
    return account
  }

  async recordValidation(accountId: string, error = ''): Promise<void> {
    await this.env.DB.prepare(
      `UPDATE custom_mail_accounts SET status = ?, last_validated = ?,
       last_error = ?, updated_at = ? WHERE id = ? AND user_id = ?`,
    ).bind(
      error ? 'error' : 'active',
      new Date().toISOString(),
      error.slice(0, 300),
      new Date().toISOString(),
      accountId,
      this.userId,
    ).run()
  }
}
