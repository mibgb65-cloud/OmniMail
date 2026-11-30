export const MAILBOX_LIFECYCLE_MIGRATION = '0043_mailbox_lifecycle.sql'

export const MAILBOX_LIFECYCLE_RECOVERY = {
  name: MAILBOX_LIFECYCLE_MIGRATION,
  statements: [
    `ALTER TABLE mailboxes ADD COLUMN expires_at INTEGER
       CHECK (expires_at IS NULL OR (expires_at > 0 AND category = 'temporary' AND is_primary = 0))`,
    'ALTER TABLE mailboxes ADD COLUMN expiry_claim TEXT',
    'ALTER TABLE mailboxes ADD COLUMN expiry_attempt_at INTEGER NOT NULL DEFAULT 0',
    "ALTER TABLE mailboxes ADD COLUMN generation TEXT NOT NULL DEFAULT ''",
    'ALTER TABLE mailboxes ADD COLUMN archive_of TEXT',
    'ALTER TABLE mailboxes ADD COLUMN sort_order INTEGER NOT NULL DEFAULT 2147483647',
    `CREATE INDEX IF NOT EXISTS idx_mailboxes_expiry ON mailboxes(expires_at, address)
       WHERE expires_at IS NOT NULL`,
    `CREATE TRIGGER IF NOT EXISTS trg_mailbox_lifecycle_mail_state
     AFTER UPDATE OF category, expires_at ON mailboxes
     WHEN OLD.category IS NOT NEW.category OR OLD.expires_at IS NOT NEW.expires_at
     BEGIN
       INSERT INTO mail_state_versions (user_id, version, updated_at)
       SELECT NEW.user_id, 1, unixepoch() WHERE EXISTS (SELECT 1 FROM users WHERE id = NEW.user_id)
       ON CONFLICT(user_id) DO UPDATE SET version = mail_state_versions.version + 1, updated_at = excluded.updated_at;
     END`,
    `CREATE TABLE IF NOT EXISTS mailbox_transfers (
      id TEXT PRIMARY KEY,
      address TEXT NOT NULL COLLATE NOCASE,
      generation TEXT NOT NULL,
      sender_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      recipient_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      include_history INTEGER NOT NULL CHECK (include_history IN (0, 1)),
      status TEXT NOT NULL CHECK (status IN ('pending', 'accepted', 'declined', 'cancelled', 'expired')),
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      operation_id TEXT,
      CHECK (sender_id <> recipient_id)
    )`,
    `CREATE UNIQUE INDEX IF NOT EXISTS idx_mailbox_transfers_pending ON mailbox_transfers(address)
       WHERE status = 'pending'`,
    'CREATE INDEX IF NOT EXISTS idx_mailbox_transfers_sender ON mailbox_transfers(sender_id, created_at DESC, id)',
    'CREATE INDEX IF NOT EXISTS idx_mailbox_transfers_recipient ON mailbox_transfers(recipient_id, created_at DESC, id)',
  ],
}
