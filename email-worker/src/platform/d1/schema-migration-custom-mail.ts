export const CUSTOM_MAIL_MIGRATION = '0044_custom_mail.sql'

export const CUSTOM_MAIL_RECOVERY = {
  name: CUSTOM_MAIL_MIGRATION,
  statements: [
    `CREATE TABLE IF NOT EXISTS custom_mail_accounts (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      email TEXT NOT NULL COLLATE NOCASE,
      username TEXT NOT NULL,
      password_cipher TEXT NOT NULL,
      imap_host TEXT NOT NULL,
      imap_port INTEGER NOT NULL CHECK (imap_port BETWEEN 1 AND 65535),
      imap_security TEXT NOT NULL DEFAULT 'ssl'
        CHECK (imap_security IN ('ssl', 'starttls', 'none')),
      smtp_host TEXT NOT NULL DEFAULT '',
      smtp_port INTEGER NOT NULL DEFAULT 0 CHECK (smtp_port BETWEEN 0 AND 65535),
      smtp_security TEXT NOT NULL DEFAULT 'ssl'
        CHECK (smtp_security IN ('ssl', 'starttls', 'none')),
      smtp_username TEXT NOT NULL DEFAULT '',
      smtp_password_cipher TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'active'
        CHECK (status IN ('active', 'error')),
      last_validated TEXT NOT NULL DEFAULT '',
      last_error TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE (user_id, email)
    )`,
    `CREATE INDEX IF NOT EXISTS idx_custom_mail_accounts_user
     ON custom_mail_accounts(user_id, created_at, id)`,
  ],
} as const
