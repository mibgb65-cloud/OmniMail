export type CustomMailSecurity = 'ssl' | 'starttls' | 'none'

export type CustomMailAccountStatus = 'active' | 'error'

export interface CustomMailAccount {
  id: string
  userId: string
  name: string
  email: string
  username: string
  password: string
  imapHost: string
  imapPort: number
  imapSecurity: CustomMailSecurity
  smtpHost: string
  smtpPort: number
  smtpSecurity: CustomMailSecurity
  smtpUsername: string
  smtpPassword: string
  status: CustomMailAccountStatus
  lastValidated: string
  lastError: string
  createdAt: string
}

export interface CustomMailAccountRow {
  id: string
  user_id: string
  name: string
  email: string
  username: string
  password_cipher: string
  imap_host: string
  imap_port: number
  imap_security: CustomMailSecurity
  smtp_host: string
  smtp_port: number
  smtp_security: CustomMailSecurity
  smtp_username: string
  smtp_password_cipher: string
  status: CustomMailAccountStatus
  last_validated: string
  last_error: string
  created_at: string
}

export interface PublicCustomMailAccount {
  id: string
  name: string
  email: string
  username: string
  imapHost: string
  imapPort: number
  imapSecurity: CustomMailSecurity
  smtpHost: string
  smtpPort: number
  smtpSecurity: CustomMailSecurity
  smtpUsername: string
  hasPassword: boolean
  hasSmtpPassword: boolean
  status: CustomMailAccountStatus
  lastValidated: string
  lastError: string
  createdAt: string
}

export interface CustomMailMessage {
  id: string
  from: string
  to: string
  subject: string
  date: string
  preview: string
  body: string
  html: string
  isRead?: boolean
}

export function isCustomMailMessageUid(value: unknown): value is string {
  if (typeof value !== 'string' || !value || value.length > 10) return false
  const uid = Number(value)
  // 仅允许规范的 32 位正整数，防止控制字符或 UID 序列进入 IMAP 读写命令。
  return Number.isInteger(uid) && uid > 0 && uid <= 0xffff_ffff && String(uid) === value
}

export function customMailSmtpConfigured(account: Pick<CustomMailAccount, 'smtpHost'>): boolean {
  return Boolean(account.smtpHost)
}
