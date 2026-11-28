ALTER TABLE mailboxes ADD COLUMN category TEXT NOT NULL DEFAULT 'daily'
  CHECK (category IN ('daily', 'temporary', 'automation') AND (is_primary = 0 OR category = 'daily'));
