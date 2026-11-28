import { env } from 'cloudflare:workers'
import { applyD1Migrations, createExecutionContext, introspectWorkflowInstance } from 'cloudflare:test'
import { beforeAll, describe, expect, it } from 'vitest'
import worker from '../src/index'
import { createSessionToken, storeSession } from '../src/features/auth/session/auth'
import { finishMailboxCleanup, scheduleExpiredMailboxes } from '../src/features/mailboxes/mailbox-expiry'
import { purgeMailboxMessagesBatch } from '../src/platform/scheduling/cleanup'
import { purgeMailboxDrafts } from '../src/features/drafts/draft-api'
import { mailboxForRecipient, receiveEmail } from '../src/app/handlers/mail'
import type { CleanupWorkflowParams, Env } from '../src/app/types'

const owner = '00000000-0000-4000-8000-000000000001'
const recipient = '00000000-0000-4000-8000-000000000002'
const outsider = '00000000-0000-4000-8000-000000000003'
const tokens = Object.fromEntries([owner, recipient, outsider].map((id) => [id, createSessionToken()]))
const addressOf = (local: string) => `${local}@lifecycle.example.com`

beforeAll(async () => {
  await applyD1Migrations(env.DB, env.TEST_MIGRATIONS)
  await env.DB.batch([
    env.DB.prepare("INSERT INTO domains (name) VALUES ('lifecycle.example.com')"),
    ...[owner, recipient, outsider].flatMap((id, index) => [
      env.DB.prepare(`INSERT INTO users (id, email, display_name, password_hash,
          role, mailbox_limit, can_create_mailboxes, can_reply, storage_quota_bytes)
        VALUES (?, ?, 'Lifecycle test', 'test', 'user', 30, 1, 1, 1000)`).bind(id, `u${index}@example.com`),
      env.DB.prepare('INSERT INTO mailboxes (address, user_id, is_primary) VALUES (?, ?, 1)')
        .bind(addressOf(`primary-${index}`), id),
    ]),
  ])
  await Promise.all(Object.entries(tokens).map(([id, token]) => storeSession(env.DB, id, token)))
})

function request(path: string, id = owner, method = 'GET', body?: unknown) {
  return worker.fetch(new Request(`https://mail.example.com${path}`, {
    method,
    headers: { Cookie: `omnimail_session=${tokens[id]}`, Origin: 'https://mail.example.com', 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  }), env, createExecutionContext())
}

const mailboxPath = (address: string) => `/api/mailboxes/${encodeURIComponent(address)}`

async function add(address: string, category = 'daily', expiresInDays?: number) {
  const result = await request('/api/mailboxes', owner, 'POST', { address, category, expiresInDays })
  expect(result.status).toBe(201)
}

async function seededMessage(address: string, key: string, bytes: number, status = 'ready') {
  await env.MAIL_BUCKET.put(`bodies/${key}.json`, JSON.stringify({ text: 'private test body', html: '' }))
  await env.MAIL_BUCKET.put(`attachments/${key}`, 'private attachment')
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO messages (id, mailbox_address, direction, status, folder, sender_address, subject,
       body_key, quota_bytes, received_at) VALUES (?, ?, 'incoming', ?, 'inbox', 'sender@example.com',
       'Private test subject', ?, ?, unixepoch())`).bind(key, address, status, `bodies/${key}.json`, bytes),
    env.DB.prepare(`INSERT INTO attachments (id, message_id, filename, content_type, size, r2_key, disposition)
      VALUES (?, ?, 'secret.txt', 'text/plain', 18, ?, 'attachment')`).bind(`${key}-a`, key, `attachments/${key}`),
    env.DB.prepare('UPDATE users SET storage_used_bytes = storage_used_bytes + ? WHERE id = ?').bind(bytes, owner),
  ])
}

async function offer(address: string, includeHistory: boolean) {
  const result = await request('/api/mailbox-transfers', owner, 'POST', { address, recipientId: recipient, includeHistory })
  expect(result.status).toBe(201)
  return (await result.json<{ id: string }>()).id
}

function decision(id: string, actor: string, action: string) {
  return request(`/api/mailbox-transfers/${id}`, actor, 'PATCH', { action })
}

async function storage(id: string) {
  return env.DB.prepare('SELECT storage_used_bytes FROM users WHERE id = ?').bind(id).first<number>('storage_used_bytes')
}

describe('temporary mailbox lifecycle', () => {
  it('sets and cancels a lifetime without retroactively expiring categorized addresses', async () => {
    const address = addressOf('cancel-expiry')
    await add(address, 'temporary', 3)
    const saved = await env.DB.prepare('SELECT expires_at FROM mailboxes WHERE address = ?').bind(address).first<number>('expires_at')
    expect(saved).toBeGreaterThan(Math.floor(Date.now() / 1000) + 2 * 86400)
    expect((await request(mailboxPath(address), owner, 'PATCH', { expiresInDays: 0 })).status).toBe(400)
    expect((await request(mailboxPath(address), owner, 'PATCH', { expiresInDays: null })).status).toBe(200)
    expect(await env.DB.prepare('SELECT expires_at FROM mailboxes WHERE address = ?').bind(address).first('expires_at')).toBeNull()
    expect(await mailboxForRecipient(env, address)).toMatchObject({ userId: owner })
  })

  it('blocks delivery at expiry and safely retries cleanup, deleting attachments and debiting quota once', async () => {
    const address = addressOf('expired-test')
    const alias = addressOf('expired-test+tag')
    await add(address, 'temporary', 3)
    const oldUsage = await storage(owner)
    await seededMessage(address, 'exp-message', 42)
    await env.DB.prepare('UPDATE mailboxes SET expires_at = unixepoch() WHERE address = ?').bind(address).run()
    expect(await mailboxForRecipient(env, address)).toBeNull()
    expect(await mailboxForRecipient(env, alias)).toBeNull()
    expect((await request(mailboxPath(address), owner, 'PATCH', { expiresInDays: null })).status).toBe(404)
    expect((await request('/api/messages/exp-message')).status).toBe(404)
    expect((await request('/api/messages/exp-message/attachments/exp-message-a')).status).toBe(404)
    const snapshots = await (await request('/api/mailboxes')).json<{ mailboxes: { address: string }[] }>()
    expect(snapshots.mailboxes.some((item) => item.address === address)).toBe(false)

    let deletion: CleanupWorkflowParams['mailboxDeletion']
    const simulated = { ...env, CLEANUP_WORKFLOW: { create: async ({ params }: { params: CleanupWorkflowParams }) => {
      deletion = params.mailboxDeletion
      throw new Error('test the ambiguous submission failure')
    } } } as unknown as Env
    const now = Math.floor(Date.now() / 1000)
    await scheduleExpiredMailboxes(simulated, now)
    const originalClaim = deletion?.expiryClaim
    expect(originalClaim).toBeTruthy()
    await scheduleExpiredMailboxes(simulated, now + 1800)
    expect(deletion?.expiryClaim).toEqual(originalClaim)
    if (!deletion) throw new Error('Expected a cleanup claim')

    expect(await purgeMailboxMessagesBatch(env, owner, address, 'wrong-claim')).toBe(0)
    expect(await purgeMailboxMessagesBatch(env, owner, address, deletion.expiryClaim)).toBe(1)
    expect(await purgeMailboxMessagesBatch(env, owner, address, deletion.expiryClaim)).toBe(0)
    await purgeMailboxDrafts(env, owner, address, deletion.expiryClaim)
    await finishMailboxCleanup(env.DB, deletion)
    await finishMailboxCleanup(env.DB, deletion)
    expect(await storage(owner)).toEqual(oldUsage)
    expect(await env.MAIL_BUCKET.head('attachments/exp-message')).toBeNull()
    expect(await env.DB.prepare('SELECT 1 FROM mailboxes WHERE address = ?').bind(address).first()).toBeNull()
  })

  it('runs the local Cleanup Workflow and releases the address after deleting a stored draft attachment', async () => {
    const address = addressOf('workflow-expiry')
    const claim = crypto.randomUUID()
    const now = Math.floor(Date.now() / 1000)
    const workflowId = `mailbox-expire-${claim}-${now}`
    await add(address, 'temporary', 3)
    const oldUsage = await storage(owner)
    const draftKey = 'drafts/workflow-expiry/attachment'
    await env.MAIL_BUCKET.put(draftKey, 'example')
    await env.DB.batch([
      env.DB.prepare('UPDATE mailboxes SET expires_at = ?, expiry_claim = ? WHERE address = ?').bind(now, claim, address),
      env.DB.prepare(`INSERT INTO mail_drafts (id, user_id, mailbox_address, created_at, updated_at)
        VALUES ('workflow-draft', ?, ?, 1, 1)`).bind(owner, address),
      env.DB.prepare(`INSERT INTO mail_draft_attachments (id, draft_id, filename, content_type, size, r2_key, created_at)
        VALUES ('workflow-file', 'workflow-draft', 'example.txt', 'text/plain', 7, ?, 1)`).bind(draftKey),
      env.DB.prepare('UPDATE users SET storage_used_bytes = storage_used_bytes + 7 WHERE id = ?').bind(owner),
    ])
    const instance = await introspectWorkflowInstance(env.CLEANUP_WORKFLOW!, workflowId)
    try {
      await scheduleExpiredMailboxes(env, now)
      await instance.waitForStatus('complete')
    } finally {
      await instance.dispose()
    }
    expect(await env.DB.prepare('SELECT 1 FROM mailboxes WHERE address = ?').bind(address).first()).toBeNull()
    expect(await env.MAIL_BUCKET.head(draftKey)).toBeNull()
    expect(await storage(owner)).toBe(oldUsage)
  }, 15_000)
})

describe('mailbox transfer privacy and consistency', () => {
  it('keeps prior mail and attachments with the sender when transferring only the address', async () => {
    const address = addressOf('address-only')
    await add(address)
    await seededMessage(address, 'address-only-message', 44)
    await env.DB.prepare(`INSERT INTO mail_drafts (id, user_id, mailbox_address, created_at, updated_at)
      VALUES ('transfer-draft', ?, ?, 1, 1)`).bind(owner, address).run()
    const before = await storage(owner)
    const id = await offer(address, false)
    const incoming = await (await request('/api/mailbox-transfers', recipient)).json<{ transfers: { id: string; status: string }[] }>()
    expect(incoming.transfers).toMatchObject([{ id, status: 'pending' }])
    expect((await request('/api/messages/address-only-message', recipient)).status).toBe(404)
    expect((await decision(id, outsider, 'accept')).status).toBe(409)
    expect((await decision(id, recipient, 'accept')).status).toBe(200)
    expect((await decision(id, recipient, 'accept')).status).toBe(409)
    expect(await mailboxForRecipient(env, address)).toMatchObject({ userId: recipient })
    expect(await storage(owner)).toBe(before)
    expect((await request('/api/messages/address-only-message', recipient)).status).toBe(404)
    const resource = '/api/messages/address-only-message/attachments/address-only-message-a'
    expect((await request(resource, recipient)).status).toBe(404)
    expect(await (await request(resource)).text()).toBe('private attachment')
    const result = await (await request('/api/mailboxes')).json<{ mailboxes: { archiveOf?: string; address: string }[] }>()
    const archive = result.mailboxes.find((item) => item.archiveOf === address)
    expect(archive).toBeDefined()
    expect((await (await request(`/api/messages?mailbox=${encodeURIComponent(archive!.address)}`)).json<{ messages: { id: string }[] }>())
      .messages.map(({ id }) => id)).toContain('address-only-message')
    expect(await env.DB.prepare("SELECT mailbox_address FROM mail_drafts WHERE id = 'transfer-draft'").first('mailbox_address'))
      .toBe(addressOf('primary-0'))
  })

  it('moves history and quota only on acceptance and refuses work in flight or insufficient quota', async () => {
    const address = addressOf('with-history')
    await add(address)
    await seededMessage(address, 'with-history-message', 65, 'processing')
    const senderUsed = (await storage(owner))!
    const recipientUsed = (await storage(recipient))!
    const id = await offer(address, true)
    expect((await decision(id, recipient, 'accept')).status).toBe(409)
    await env.DB.prepare("UPDATE messages SET status = 'ready' WHERE id = 'with-history-message'").run()
    await env.DB.prepare('UPDATE users SET storage_quota_bytes = ? WHERE id = ?').bind(64, recipient).run()
    expect((await decision(id, recipient, 'accept')).status).toBe(409)
    await env.DB.prepare('UPDATE users SET storage_quota_bytes = 1000 WHERE id = ?').bind(recipient).run()
    await env.DB.prepare('UPDATE users SET mailbox_limit = 1 WHERE id = ?').bind(recipient).run()
    expect((await decision(id, recipient, 'accept')).status).toBe(409)
    await env.DB.prepare('UPDATE users SET mailbox_limit = 30 WHERE id = ?').bind(recipient).run()
    expect((await Promise.all([decision(id, recipient, 'accept'), decision(id, recipient, 'accept')]))
      .map(({ status }) => status).sort()).toEqual([200, 409])
    expect(await storage(owner)).toBe(senderUsed - 65)
    expect(await storage(recipient)).toBe(recipientUsed + 65)
    const resource = '/api/messages/with-history-message/attachments/with-history-message-a'
    expect((await request(resource)).status).toBe(404)
    expect(await (await request(resource, recipient)).text()).toBe('private attachment')
  })

  it('allows only the appropriate actor to decline or cancel a pending request', async () => {
    const address = addressOf('reject-and-cancel')
    await add(address)
    const first = await offer(address, false)
    expect((await decision(first, owner, 'decline')).status).toBe(404)
    expect((await decision(first, recipient, 'decline')).status).toBe(200)
    const second = await offer(address, false)
    expect((await decision(second, recipient, 'cancel')).status).toBe(404)
    expect((await decision(second, owner, 'cancel')).status).toBe(200)
    expect(await mailboxForRecipient(env, address)).toMatchObject({ userId: owner })
  })

  it('does not transfer an expired offer or an offer from a previous address generation', async () => {
    const address = addressOf('stale-offer')
    await add(address)
    const expired = await offer(address, true)
    await env.DB.prepare('UPDATE mailbox_transfers SET expires_at = unixepoch() WHERE id = ?').bind(expired).run()
    expect((await decision(expired, recipient, 'accept')).status).toBe(409)
    const stale = await offer(address, true)
    await env.DB.prepare('UPDATE mailboxes SET generation = ? WHERE address = ?').bind(crypto.randomUUID(), address).run()
    expect((await decision(stale, recipient, 'accept')).status).toBe(409)
    expect(await mailboxForRecipient(env, address)).toMatchObject({ userId: owner })
  })

  it('does not deliver or charge an in-flight message after the address transfers', async () => {
    const address = addressOf('mail-in-flight')
    await add(address)
    const id = await offer(address, false)
    const raw = 'Subject: No cross-owner delivery\r\n\r\nTest message.'
    let key = ''
    let rejected = ''
    let queued = false
    const usage = await storage(owner)
    const simulated = {
      ...env,
      MAIL_BUCKET: {
        async put(objectKey: string, data: ArrayBuffer) {
          key = objectKey
          await env.MAIL_BUCKET.put(objectKey, data)
          expect((await decision(id, recipient, 'accept')).status).toBe(200)
        },
        delete: (objectKey: string) => env.MAIL_BUCKET.delete(objectKey),
      },
      MAIL_QUEUE: { send: async () => { queued = true } },
    } as unknown as Env
    await receiveEmail({
      to: address, from: 'sender@example.com', raw: new Response(raw).body, rawSize: raw.length,
      headers: new Headers({ 'message-id': 'flight@example.com' }), setReject: (reason: string) => { rejected = reason },
    } as ForwardableEmailMessage, simulated)
    expect(rejected).toBe('Mailbox changed during delivery')
    expect(queued).toBe(false)
    expect(await storage(owner)).toBe(usage)
    expect(await env.MAIL_BUCKET.head(key)).toBeNull()
    expect(await env.DB.prepare('SELECT 1 FROM messages WHERE mailbox_address = ?').bind(address).first()).toBeNull()
  })
})

describe('batch organization', () => {
  it('rejects mixed ownership atomically and ranks a full category', async () => {
    const first = addressOf('organize-first')
    const second = addressOf('organize-second')
    await add(first)
    await add(second)
    const organize = (action: string, addresses: string[]) =>
      request('/api/mailboxes/organize', owner, 'POST', { action, addresses, category: 'automation' })
    expect((await organize('categorize', [first, addressOf('primary-1')])).status).toBe(409)
    expect((await organize('categorize', [first, second])).status).toBe(200)
    expect((await organize('reorder', [second])).status).toBe(409)
    expect((await organize('reorder', [second, first])).status).toBe(200)
    const result = await (await request('/api/mailboxes')).json<{ mailboxes: { address: string; category: string }[] }>()
    expect(result.mailboxes.filter((item) => item.category === 'automation').map(({ address }) => address)).toEqual([second, first])
  })

  it('lists only owned mail in the requested category and invalidates a cached version when recategorized', async () => {
    const address = addressOf('category-message')
    await add(address, 'temporary')
    await seededMessage(address, 'scope-message', 12)
    const list = async (category: string, version?: number) => (await (await request(
      `/api/messages?category=${category}${version === undefined ? '' : `&version=${version}`}`,
    )).json<{ unchanged: boolean; version: number; messages: { id: string }[] }>())
    const before = await list('temporary')
    expect(before.messages.map(({ id }) => id)).toContain('scope-message')
    expect((await list('automation')).messages.map(({ id }) => id)).not.toContain('scope-message')
    expect((await request(mailboxPath(address), owner, 'PATCH', { category: 'automation' })).status).toBe(200)
    const after = await list('temporary', before.version)
    expect(after.unchanged).toBe(false)
    expect(after.messages.map(({ id }) => id)).not.toContain('scope-message')
    expect((await list('automation')).messages.map(({ id }) => id)).toContain('scope-message')
    expect((await request('/api/messages?category=temporary&domain=lifecycle.example.com')).status).toBe(400)
  })
})
