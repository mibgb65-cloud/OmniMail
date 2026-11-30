export { MAILBOX_LIFECYCLE_MIGRATION, MAILBOX_LIFECYCLE_RECOVERY } from './schema-migration-mailbox-lifecycle'
export const MAILBOX_CATEGORIES_MIGRATION = '0042_mailbox_categories.sql'

export const MAILBOX_CATEGORIES_RECOVERY = {
  name: MAILBOX_CATEGORIES_MIGRATION,
  statements: [
    `ALTER TABLE mailboxes ADD COLUMN category TEXT NOT NULL DEFAULT 'daily'
     CHECK (category IN ('daily', 'temporary', 'automation') AND (is_primary = 0 OR category = 'daily'))`,
  ],
}
