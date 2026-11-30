import { env } from 'cloudflare:workers'
import { applyD1Migrations, createExecutionContext } from 'cloudflare:test'
import { beforeAll, describe, expect, it } from 'vitest'
import worker from '../src/index'
import { createSessionToken, storeSession } from '../src/features/auth/session/auth'
import { MAILBOX_CATEGORIES_MIGRATION } from '../src/platform/d1/schema-migration-mailbox-categories'

const ownerToken = createSessionToken()
const otherToken = createSessionToken()
const noPrimaryToken = createSessionToken()
const primary = 'primary@categories.example.com'

beforeAll(async () => {
  const categoryMigration = env.TEST_MIGRATIONS.find(({ name }) => name === MAILBOX_CATEGORIES_MIGRATION)
  if (!categoryMigration) throw new Error('Mailbox category migration missing from integration configuration')
  await applyD1Migrations(env.DB, env.TEST_MIGRATIONS.filter(({ name }) => name < MAILBOX_CATEGORIES_MIGRATION))
  await env.DB.batch([
    ...['category-owner', 'category-other', 'category-new'].map((id) => env.DB.prepare(
      `INSERT INTO users (id, email, display_name, password_hash, role, mailbox_limit, can_create_mailboxes)
       VALUES (?, ?, 'Mailbox tester', 'test', 'user', 3, 1)`,
    ).bind(id, `${id}@example.com`)),
    env.DB.prepare("INSERT INTO domains (name) VALUES ('categories.example.com')"),
    env.DB.prepare("INSERT INTO mailboxes (address, user_id, is_primary) VALUES (?, 'category-owner', 1)").bind(primary),
  ])
  await applyD1Migrations(env.DB, env.TEST_MIGRATIONS.filter(({ name }) => name >= MAILBOX_CATEGORIES_MIGRATION))
  await Promise.all([
    storeSession(env.DB, 'category-owner', ownerToken),
    storeSession(env.DB, 'category-other', otherToken),
    storeSession(env.DB, 'category-new', noPrimaryToken),
  ])
})

async function mailboxes(method: string, token: string, body?: unknown, address?: string) {
  const path = address ? `/api/mailboxes/${encodeURIComponent(address)}` : '/api/mailboxes'
  return worker.fetch(new Request(`https://mail.example.com${path}`, {
    method, headers: {
      Cookie: `omnimail_session=${token}`, Origin: 'https://mail.example.com', 'Content-Type': 'application/json',
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  }), env, createExecutionContext())
}

describe('domain mailbox categories', () => {
  it('backfills existing visible mailboxes to daily and permits create, recategorize and old clients', async () => {
    const initial = await mailboxes('GET', ownerToken)
    expect(initial.status).toBe(200)
    await expect(initial.json()).resolves.toMatchObject({ mailboxes: [{ address: primary, category: 'daily', isPrimary: true }] })

    const secondary = 'secondary@categories.example.com'
    const created = await mailboxes('POST', ownerToken, { address: secondary, category: 'temporary' })
    expect(created.status).toBe(201)
    await expect(created.json()).resolves.toMatchObject({ mailbox: { category: 'temporary', isPrimary: false } })
    const moved = await mailboxes('PATCH', ownerToken, { category: 'automation' }, secondary)
    expect(moved.status).toBe(200)
    await expect(moved.json()).resolves.toMatchObject({ mailbox: { category: 'automation', isActive: true } })
    expect((await mailboxes('PATCH', ownerToken, { isPrimary: true }, secondary)).status).toBe(409)
    const disabled = await mailboxes('PATCH', ownerToken, { isActive: false }, secondary)
    expect(disabled.status).toBe(200)
    const enabled = await mailboxes('POST', ownerToken, { address: secondary })
    expect(enabled.status).toBe(200)
    await expect(enabled.json()).resolves.toMatchObject({ mailbox: { category: 'automation', isActive: true } })

    const normal = await mailboxes('POST', ownerToken, { address: 'normal@categories.example.com' })
    expect(normal.status).toBe(201)
    await expect(normal.json()).resolves.toMatchObject({ mailbox: { category: 'daily' } })
    expect((await mailboxes('POST', ownerToken, { address: 'over@categories.example.com', category: 'automation' })).status).toBe(403)
  })

  it('keeps primary mailboxes daily and denies cross-account and malformed updates', async () => {
    expect((await mailboxes('PATCH', otherToken, { category: 'temporary' }, primary)).status).toBe(404)
    expect((await mailboxes('PATCH', ownerToken, { category: 'temporary' }, primary)).status).toBe(409)
    expect((await mailboxes('PATCH', ownerToken, { category: null }, primary)).status).toBe(400)
    expect((await mailboxes('PATCH', ownerToken, { isActive: true, category: 'daily' }, primary)).status).toBe(400)
    expect((await mailboxes('POST', ownerToken, { address: 'bad@categories.example.com', category: ['daily'] })).status).toBe(400)
    expect((await mailboxes('POST', ownerToken, { address: 42, category: 'daily' })).status).toBe(400)
    expect((await mailboxes('POST', noPrimaryToken, { address: 'first@categories.example.com', category: 'temporary' })).status).toBe(409)
  })
})
