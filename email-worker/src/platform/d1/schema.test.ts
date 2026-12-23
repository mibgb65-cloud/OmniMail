import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { ensureSchema } from './schema'
import { TELEGRAM_RECOVERY } from './schema-migration-telegram'
import { TELEGRAM_BODY_RECOVERY } from './schema-migration-telegram-body'
import { TELEGRAM_RICH_RECOVERY } from './schema-migration-telegram-rich'
import { DOMAIN_CLEANUP_RECOVERY } from './schema-migration-domain-cleanup'

interface MockStatement {
  sql: string
  bindings: unknown[]
  bind: (...values: unknown[]) => MockStatement
  first: () => Promise<unknown>
  run: () => Promise<unknown>
}

function database(options: {
  migrationTable?: boolean
  legacyVersion?: string
  applied?: string[]
  concurrentMigration?: string
  scopesPresent?: boolean
  failBatchOnce?: boolean
} = {}) {
  let migrationTable = options.migrationTable ?? true
  const applied = new Set(options.applied ?? [])
  const batches: MockStatement[][] = []
  let concurrentMigration = options.concurrentMigration
  let failBatchOnce = options.failBatchOnce ?? false

  const prepare = vi.fn((sql: string) => {
    const statement: MockStatement = {
      sql,
      bindings: [],
      bind: vi.fn((...values: unknown[]) => {
        statement.bindings = values
        return statement
      }),
      first: vi.fn(async () => {
        if (sql.includes("name = 'd1_migrations'")) {
          return migrationTable ? { found: 1 } : null
        }
        if (sql.includes("key = 'schema_version'")) {
          return options.legacyVersion ? { value: options.legacyVersion } : null
        }
        if (sql.includes('SELECT 1 AS applied FROM d1_migrations')) {
          return applied.has(String(statement.bindings[0])) ? { applied: 1 } : null
        }
        if (sql.includes("pragma_table_info('device_sessions')")) {
          return options.scopesPresent ? { present: 1 } : null
        }
        return null
      }),
      run: vi.fn(async () => {
        if (sql.includes('d1_migrations (name)')) {
          applied.add(String(statement.bindings[0]))
        }
        return { success: true }
      }),
    }
    return statement
  })
  const batch = vi.fn(async (statements: MockStatement[]) => {
    batches.push(statements)
    if (failBatchOnce) {
      failBatchOnce = false
      throw new Error('temporary D1 failure')
    }
    if (statements.some(({ sql }) => sql.includes('CREATE TABLE IF NOT EXISTS d1_migrations'))) {
      migrationTable = true
    }
    for (const statement of statements) {
      if (statement.sql.includes('d1_migrations (name)')) {
        applied.add(String(statement.bindings[0]))
      }
    }
    if (concurrentMigration && applied.has(concurrentMigration)) {
      concurrentMigration = undefined
      throw new Error('migration completed by another isolate')
    }
    return []
  })

  return {
    db: { prepare, batch } as unknown as D1Database,
    applied,
    batches,
    prepare,
    batch,
  }
}

const MAILBOX_CATEGORY_MIGRATION = '0042_mailbox_categories.sql'
const LIFECYCLE_MIGRATION = '0043_mailbox_lifecycle.sql'
const DOMAIN_MIGRATION = '0041_domain_mailbox_cleanup.sql'
const CUSTOM_MAIL_MIGRATION = '0044_custom_mail.sql'
const MIGRATIONS_THROUGH_NOTIFICATIONS = [
  '0015_message_translations.sql',
  '0016_translation_permissions.sql',
  '0017_multiple_drafts.sql',
  '0018_schema_baseline_and_message_indexes.sql',
  '0019_extension_authorization.sql',
  '0020_device_token_scopes.sql',
  '0021_icloud_accounts.sql',
  '0022_consistency_guards.sql',
  '0023_linux_do_mail_accounts.sql',
  '0024_linux_do_mail_outbound.sql',
  '0025_gmail_imap.sql',
  '0026_gmail_unlimited_accounts.sql',
  '0027_microsoft_imap.sql',
  '0028_microsoft_oauth_combination_password.sql',
  '0029_qq_mail_imap.sql',
  '0030_qq_mail_smtp.sql',
  '0031_qq_mail_identities.sql',
  '0033_naver_mail_imap.sql',
  '0034_yandex_mail_imap.sql',
  '0035_external_mail_indexes.sql',
  '0036_message_read_optimization.sql',
  '0037_mail_notification_versions.sql',
]
const MAIN_MIGRATIONS = [
  ...MIGRATIONS_THROUGH_NOTIFICATIONS,
  '0038_telegram_notifications.sql',
  '0039_telegram_message_body.sql',
  '0040_telegram_rich_body.sql',
  DOMAIN_MIGRATION,
]
const FINAL_MIGRATIONS = [...MAIN_MIGRATIONS, MAILBOX_CATEGORY_MIGRATION, LIFECYCLE_MIGRATION, CUSTOM_MAIL_MIGRATION]

describe('D1 migration check', () => {
  it('keeps the Telegram recovery statements aligned with the migration file', () => {
    for (const migration of [TELEGRAM_RECOVERY, TELEGRAM_BODY_RECOVERY, TELEGRAM_RICH_RECOVERY, DOMAIN_CLEANUP_RECOVERY]) {
      const sql = readFileSync(join(process.cwd(), 'migrations', migration.name), 'utf8')
        .replaceAll('\r\n', '\n')
      for (const statement of migration.statements) {
        expect(sql).toContain(`${statement.replaceAll('\r\n', '\n')};`)
      }
    }
  })

  it('uses the latest migration as the fast path once per binding', async () => {
    const fixture = database({ applied: FINAL_MIGRATIONS })
    await ensureSchema(fixture.db)
    await ensureSchema(fixture.db)

    expect(fixture.batch).not.toHaveBeenCalled()
    const checkedMigrations = fixture.prepare.mock.results
      .map(({ value }) => (value as MockStatement).bindings[0])
      .filter(Boolean)
    expect(checkedMigrations).toEqual([CUSTOM_MAIL_MIGRATION, DOMAIN_MIGRATION])
  })

  it('applies Telegram notifications 0038 to an existing 0037 installation', async () => {
    const fixture = database({ applied: MIGRATIONS_THROUGH_NOTIFICATIONS })

    await ensureSchema(fixture.db)

    expect(fixture.batch).toHaveBeenCalledTimes(7)
    expect(fixture.applied.has('0038_telegram_notifications.sql')).toBe(true)
    expect(fixture.applied.has('0039_telegram_message_body.sql')).toBe(true)
    expect(fixture.applied.has('0040_telegram_rich_body.sql')).toBe(true)
  })

  it('applies body opt-in 0039 to an existing 0038 installation', async () => {
    const fixture = database({ applied: MAIN_MIGRATIONS.slice(0, -3) })
    await ensureSchema(fixture.db)
    expect(fixture.batch).toHaveBeenCalledTimes(6)
    expect(fixture.applied.has('0039_telegram_message_body.sql')).toBe(true)
    expect(fixture.applied.has('0040_telegram_rich_body.sql')).toBe(true)
  })

  it('applies rich body 0040 to an existing 0039 installation', async () => {
    const fixture = database({ applied: MAIN_MIGRATIONS.slice(0, -2) })
    await ensureSchema(fixture.db)
    expect(fixture.batch).toHaveBeenCalledTimes(5)
    expect(fixture.applied.has('0040_telegram_rich_body.sql')).toBe(true)
  })

  it('backfills main migrations on a dev database already at 0043', async () => {
    const fixture = database({ applied: [...MIGRATIONS_THROUGH_NOTIFICATIONS, MAILBOX_CATEGORY_MIGRATION, LIFECYCLE_MIGRATION] })
    await ensureSchema(fixture.db)
    expect(fixture.batch).toHaveBeenCalledTimes(5)
    expect(fixture.applied.has(DOMAIN_MIGRATION)).toBe(true)
  })

  it('adds expiry and transfer support to an existing category installation', async () => {
    const fixture = database({ applied: [...FINAL_MIGRATIONS.slice(0, -2)] })

    await ensureSchema(fixture.db)

    expect(fixture.batch).toHaveBeenCalledTimes(2)
    expect(fixture.applied.has(LIFECYCLE_MIGRATION)).toBe(true)
    expect(fixture.applied.has(CUSTOM_MAIL_MIGRATION)).toBe(true)
  })

  it('applies the custom mail migration to an existing 0043 installation', async () => {
    const fixture = database({ applied: FINAL_MIGRATIONS.slice(0, -1) })

    await ensureSchema(fixture.db)

    expect(fixture.batch).toHaveBeenCalledOnce()
    expect(fixture.applied.has(CUSTOM_MAIL_MIGRATION)).toBe(true)
  })

  it('applies notification versions 0037 and categories to an existing 0036 installation', async () => {
    const fixture = database({ applied: MIGRATIONS_THROUGH_NOTIFICATIONS.slice(0, -1) })

    await ensureSchema(fixture.db)

    expect(fixture.batch).toHaveBeenCalledTimes(8)
    expect(fixture.applied.has('0037_mail_notification_versions.sql')).toBe(true)
    expect(fixture.applied.has(MAILBOX_CATEGORY_MIGRATION)).toBe(true)
  })

  it('recovers from 0035 through read optimization and notification versions', async () => {
    const fixture = database({ applied: MIGRATIONS_THROUGH_NOTIFICATIONS.slice(0, -2) })

    await ensureSchema(fixture.db)

    expect(fixture.batch).toHaveBeenCalledTimes(9)
    expect(fixture.applied.has('0032_netease_mail.sql')).toBe(false)
    expect(fixture.applied.has('0033_naver_mail_imap.sql')).toBe(true)
    expect(fixture.applied.has('0034_yandex_mail_imap.sql')).toBe(true)
    expect(fixture.applied.has('0037_mail_notification_versions.sql')).toBe(true)
    expect(fixture.applied.has('0038_telegram_notifications.sql')).toBe(true)
    expect(fixture.applied.has('0039_telegram_message_body.sql')).toBe(true)
    expect(fixture.applied.has('0040_telegram_rich_body.sql')).toBe(true)
  })

  it('applies current migrations when a test database already recorded NetEase 0032', async () => {
    const fixture = database({
      applied: [...MIGRATIONS_THROUGH_NOTIFICATIONS.slice(0, -2), '0032_netease_mail.sql'],
    })

    await ensureSchema(fixture.db)

    expect(fixture.batch).toHaveBeenCalledTimes(9)
    expect(fixture.applied.has('0032_netease_mail.sql')).toBe(true)
    expect(fixture.applied.has('0033_naver_mail_imap.sql')).toBe(true)
    expect(fixture.applied.has('0034_yandex_mail_imap.sql')).toBe(true)
    expect(fixture.applied.has('0037_mail_notification_versions.sql')).toBe(true)
    expect(fixture.applied.has('0038_telegram_notifications.sql')).toBe(true)
    expect(fixture.applied.has('0039_telegram_message_body.sql')).toBe(true)
    expect(fixture.applied.has('0040_telegram_rich_body.sql')).toBe(true)
  })

  it.each([
    ['2026-07-29-p5-outbound-rate-limit-admin', 14, 30],
    ['2026-08-01-p2-translation-permissions', 16, 28],
    ['2026-08-03-p3-multiple-drafts', 17, 27],
  ])('recovers legacy schema %s through migration 0044', async (
    legacyVersion,
    baseline,
    batchCount,
  ) => {
    const fixture = database({ migrationTable: false, legacyVersion })
    await ensureSchema(fixture.db)

    expect(fixture.batch).toHaveBeenCalledTimes(batchCount)
    expect(fixture.batches[0]).toHaveLength(baseline + 1)
    expect(fixture.applied.size).toBe(43)
    expect(fixture.applied.has('0020_device_token_scopes.sql')).toBe(true)
    expect(fixture.applied.has('0021_icloud_accounts.sql')).toBe(true)
    expect(fixture.applied.has('0022_consistency_guards.sql')).toBe(true)
    expect(fixture.applied.has('0023_linux_do_mail_accounts.sql')).toBe(true)
    expect(fixture.applied.has('0024_linux_do_mail_outbound.sql')).toBe(true)
    expect(fixture.applied.has('0025_gmail_imap.sql')).toBe(true)
    expect(fixture.applied.has('0026_gmail_unlimited_accounts.sql')).toBe(true)
    expect(fixture.applied.has('0027_microsoft_imap.sql')).toBe(true)
    expect(fixture.applied.has('0028_microsoft_oauth_combination_password.sql')).toBe(true)
    expect(fixture.applied.has('0029_qq_mail_imap.sql')).toBe(true)
    expect(fixture.applied.has('0030_qq_mail_smtp.sql')).toBe(true)
    expect(fixture.applied.has('0031_qq_mail_identities.sql')).toBe(true)
    expect(fixture.applied.has('0033_naver_mail_imap.sql')).toBe(true)
    expect(fixture.applied.has('0034_yandex_mail_imap.sql')).toBe(true)
    expect(fixture.applied.has('0037_mail_notification_versions.sql')).toBe(true)
    expect(fixture.applied.has('0038_telegram_notifications.sql')).toBe(true)
    expect(fixture.applied.has('0039_telegram_message_body.sql')).toBe(true)
    expect(fixture.applied.has('0040_telegram_rich_body.sql')).toBe(true)
    expect(fixture.prepare).toHaveBeenCalledWith(
      "ALTER TABLE device_sessions ADD COLUMN scopes TEXT NOT NULL DEFAULT '*'",
    )
    expect(fixture.prepare.mock.calls.some(([sql]) => (
      String(sql).includes('CREATE TABLE IF NOT EXISTS icloud_accounts')
    ))).toBe(true)
    expect(fixture.prepare.mock.calls.some(([sql]) => (
      String(sql).includes('CREATE TABLE IF NOT EXISTS linux_do_mail_accounts')
    ))).toBe(true)
    expect(fixture.prepare.mock.calls.some(([sql]) => (
      String(sql).includes('CREATE TABLE IF NOT EXISTS gmail_imap_accounts')
    ))).toBe(true)
    expect(fixture.prepare.mock.calls.some(([sql]) => (
      String(sql).includes('CREATE TABLE IF NOT EXISTS microsoft_imap_accounts')
    ))).toBe(true)
    expect(fixture.prepare.mock.calls.some(([sql]) => (
      String(sql).includes('CREATE TABLE IF NOT EXISTS qq_mail_accounts')
    ))).toBe(true)
    expect(fixture.prepare.mock.calls.some(([sql]) => (
      String(sql).includes('CREATE TABLE IF NOT EXISTS naver_mail_accounts')
    ))).toBe(true)
    expect(fixture.prepare.mock.calls.some(([sql]) => (
      String(sql).includes('CREATE TABLE IF NOT EXISTS yandex_mail_accounts')
    ))).toBe(true)
  })

  it('repairs migration records left empty by an earlier failed Wrangler run', async () => {
    const fixture = database({
      migrationTable: true,
      legacyVersion: '2026-08-03-p3-multiple-drafts',
    })

    await ensureSchema(fixture.db)

    expect(fixture.applied.size).toBe(43)
    expect(fixture.batches[0]).toHaveLength(18)
  })

  it('does not guess a baseline for an unknown legacy database', async () => {
    const fixture = database({
      migrationTable: false,
      legacyVersion: 'unknown-schema',
    })

    await expect(ensureSchema(fixture.db)).rejects.toThrow(
      '无法识别旧版数据库结构标记：unknown-schema',
    )
    expect(fixture.batch).not.toHaveBeenCalled()
  })

  it('records an existing scopes column before applying the iCloud migration', async () => {
    const fixture = database({
      applied: MIGRATIONS_THROUGH_NOTIFICATIONS.slice(0, -2),
      scopesPresent: true,
    })

    await ensureSchema(fixture.db)

    expect(fixture.applied.has('0020_device_token_scopes.sql')).toBe(true)
    expect(fixture.applied.has('0021_icloud_accounts.sql')).toBe(true)
    expect(fixture.prepare).not.toHaveBeenCalledWith(
      "ALTER TABLE device_sessions ADD COLUMN scopes TEXT NOT NULL DEFAULT '*'",
    )
    expect(fixture.batch).toHaveBeenCalledTimes(9)
  })

  it('accepts a concurrent migration completed by another isolate', async () => {
    const fixture = database({
      applied: FINAL_MIGRATIONS.slice(0, -1),
      concurrentMigration: CUSTOM_MAIL_MIGRATION,
    })

    await expect(ensureSchema(fixture.db)).resolves.toBeUndefined()
    expect(fixture.batch).toHaveBeenCalledOnce()
  })

  it('drops a rejected cached check so the next request can retry', async () => {
    const fixture = database({
      applied: FINAL_MIGRATIONS.slice(0, -1),
      failBatchOnce: true,
    })

    await expect(ensureSchema(fixture.db)).rejects.toThrow(CUSTOM_MAIL_MIGRATION)
    await expect(ensureSchema(fixture.db)).resolves.toBeUndefined()
    expect(fixture.batch).toHaveBeenCalledTimes(2)
  })
})
