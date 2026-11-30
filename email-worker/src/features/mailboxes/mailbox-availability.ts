// 仅限源码中固定的 SQL 列名前缀；任何请求值都必须另行绑定。
export function mailboxUnexpired(prefix = ''): string {
  return `(${prefix}expires_at IS NULL OR ${prefix}expires_at > unixepoch())`
}

export const MAILBOX_ARCHIVE_DOMAIN = 'archive.omnimail.invalid'
export type MailboxCleanupGuard = { expiryClaim?: string; generation?: string; domainCleanupId?: string }
export type MailboxCategory = 'daily' | 'temporary' | 'automation'

export function isMailboxCategory(value: unknown): value is MailboxCategory {
  return value === 'daily' || value === 'temporary' || value === 'automation'
}

export function mailboxAddressIsArchive(address: string): boolean {
  return address.endsWith(`@${MAILBOX_ARCHIVE_DOMAIN}`)
}

export function mailboxLifetimeDays(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 30
}
