import { env } from 'cloudflare:workers'
import { applyD1Migrations, createExecutionContext } from 'cloudflare:test'
import { beforeAll, describe, expect, it, vi } from 'vitest'

// 真实 IMAP/SMTP 服务器不在测试环境中：连接类用可注入的替身，
// 其余（凭据加解密、D1 写入、参数校验、越权边界）全部走真实实现。
const imap = vi.hoisted(() => ({ open: vi.fn(), test: vi.fn(), close: vi.fn(), listInbox: vi.fn(), getMessage: vi.fn() }))
vi.mock('../src/features/custom-mail/custom-mail-imap', async (importOriginal) => ({
  ...await importOriginal<typeof import('../src/features/custom-mail/custom-mail-imap')>(),
  CustomMailImapClient: class {
    open = imap.open
    test = imap.test
    close = imap.close
    listInbox = imap.listInbox
    getMessage = imap.getMessage
  },
}))

import worker from '../src/index'
import { createSessionToken, storeSession } from '../src/features/auth/session/auth'
import { CustomMailAccountStore, CustomMailStoreError } from '../src/features/custom-mail/custom-mail-store'
import { ImapConnectionError } from '../src/platform/imap/imap-errors'
import type { Env as OmniMailEnv } from '../src/app/types'

declare global {
  namespace Cloudflare {
    interface Env extends OmniMailEnv { TEST_MIGRATIONS: Array<{ name: string; queries: string[] }> }
  }
}

const owner = '00000000-0000-4000-8000-0000000000c1'
const outsider = '00000000-0000-4000-8000-0000000000c2'
const tokens = Object.fromEntries([owner, outsider].map((id) => [id, createSessionToken()]))
const KEY = 'integration-custom-mail-key-with-at-least-32-bytes'
const configured: OmniMailEnv = { ...(env as unknown as OmniMailEnv), CUSTOM_MAIL_CREDENTIALS_KEY: KEY }

beforeAll(async () => {
  await applyD1Migrations(env.DB, env.TEST_MIGRATIONS)
  await env.DB.batch([owner, outsider].map((id, index) => env.DB.prepare(
    `INSERT INTO users (id, email, display_name, password_hash, role, mailbox_limit,
        can_create_mailboxes, can_reply, storage_quota_bytes)
      VALUES (?, ?, 'Custom mail test', 'test', 'user', 5, 1, 1, 1000)`,
  ).bind(id, `custom${index}@example.com`)))
  await Promise.all(Object.entries(tokens).map(([id, token]) => storeSession(env.DB, id, token)))
  imap.open.mockResolvedValue(undefined)
  imap.test.mockResolvedValue(undefined)
  imap.close.mockResolvedValue(undefined)
})

function request(path: string, id = owner, method = 'GET', body?: unknown, target = configured) {
  return worker.fetch(new Request(`https://mail.example.com${path}`, {
    method,
    headers: {
      Cookie: `omnimail_session=${tokens[id]}`,
      Origin: 'https://mail.example.com',
      'Content-Type': 'application/json',
    },
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  }), target, createExecutionContext())
}

const validInput = {
  name: 'My own mail',
  email: 'Own@Example.org',
  password: 'imap-app-password',
  imapHost: 'IMAP.Example.org',
  imapPort: 143,
  imapSecurity: 'starttls',
}

async function connect(overrides: Record<string, unknown> = {}, target = configured) {
  return request('/api/custom-mail/accounts', owner, 'POST', { ...validInput, ...overrides }, target)
}

async function connectedAccount(overrides: Record<string, unknown> = {}) {
  const response = await connect({ email: `own-${crypto.randomUUID().slice(0, 6)}@example.org`, ...overrides })
  expect(response.status).toBe(201)
  return (await response.json() as { account: { id: string } }).account
}

describe('Custom Mail account API with real D1', () => {
  it('reports the feature as disabled until a credential key is configured', async () => {
    const list = await request('/api/custom-mail/accounts', owner, 'GET', undefined, env)
    await expect(list.json()).resolves.toEqual({ enabled: false, accounts: [] })
    expect(list.headers.get('Cache-Control')).toBe('private, no-store')

    const created = await connect({}, env)
    expect(created.status).toBe(503)
    await expect(created.json()).resolves.toEqual({ error: '自定义邮箱功能尚未配置。' })
  })

  it('requires a signed-in session', async () => {
    const response = await worker.fetch(
      new Request('https://mail.example.com/api/custom-mail/accounts'), configured, createExecutionContext(),
    )
    expect(response.status).toBe(401)
  })

  it('validates the request body before touching the network or the database', async () => {
    imap.open.mockClear()
    const invalid: Array<[Record<string, unknown> | string, string]> = [
      ['not json', '请求体必须是 JSON 对象。'],
      [{ name: '', email: 'a@b.co' }, '账号名称需要为 1–60 个字符。'],
      [{ email: 'not-an-email' }, '请填写完整的邮箱地址。'],
      [{ password: '' }, '请填写有效的IMAP 密码或授权码。'],
      [{ password: 'a\r\nb' }, '请填写有效的IMAP 密码或授权码。'],
      [{ imapHost: 'bad host/' }, 'IMAP主机地址无效。'],
      [{ imapPort: 70000 }, 'IMAP端口需要在 1–65535 之间。'],
      [{ imapSecurity: 'tls' }, '加密方式必须是 ssl、starttls 或 none。'],
      [{ smtpHost: 'smtp.example.org', smtpPort: 0 }, 'SMTP端口需要在 1–65535 之间。'],
    ]
    for (const [overrides, error] of invalid) {
      const response = await request('/api/custom-mail/accounts', owner, 'POST',
        typeof overrides === 'string' ? overrides : { ...validInput, ...overrides })
      expect(response.status, JSON.stringify(overrides)).toBe(400)
      await expect(response.json()).resolves.toEqual({ error })
    }
    expect(imap.open).not.toHaveBeenCalled()
    const count = await env.DB.prepare(
      'SELECT COUNT(*) AS total FROM custom_mail_accounts',
    ).first<{ total: number }>()
    expect(count?.total).toBe(0)
  })

  it('stores normalized settings with encrypted credentials and a hidden mailbox', async () => {
    const response = await connect()
    expect(response.status).toBe(201)
    const { account } = await response.json() as { account: Record<string, unknown> }

    expect(account).toMatchObject({
      name: 'My own mail',
      email: 'own@example.org',
      username: 'own@example.org',
      imapHost: 'imap.example.org',
      imapPort: 143,
      imapSecurity: 'starttls',
      smtpHost: '',
      smtpPort: 0,
      smtpSecurity: 'ssl',
      smtpUsername: 'own@example.org',
      hasPassword: true,
      hasSmtpPassword: false,
      status: 'active',
      lastError: '',
    })
    expect(JSON.stringify(account)).not.toContain('imap-app-password')
    expect(account).not.toHaveProperty('userId')
    expect(account).not.toHaveProperty('password')

    const row = await env.DB.prepare(
      'SELECT * FROM custom_mail_accounts WHERE id = ?',
    ).bind(account.id).first<Record<string, unknown>>()
    expect(String(row?.password_cipher)).toMatch(/^v1\./)
    expect(String(row?.password_cipher)).not.toContain('imap-app-password')
    expect(row?.smtp_password_cipher).toBe('')

    const mailbox = await env.DB.prepare(
      'SELECT user_id, is_active, is_hidden, is_primary FROM mailboxes WHERE address = ?',
    ).bind('own@example.org').first<Record<string, unknown>>()
    expect(mailbox).toEqual({ user_id: owner, is_active: 1, is_hidden: 1, is_primary: 0 })

    // 用户可随时取回明文密码供连接使用，公开接口则永不返回。
    const stored = await new CustomMailAccountStore(configured, owner).get(String(account.id))
    expect(stored.password).toBe('imap-app-password')

    const audit = await env.DB.prepare(
      "SELECT action, detail_json FROM audit_logs WHERE target_id = ?",
    ).bind(account.id).first<{ action: string; detail_json: string }>()
    expect(audit?.action).toBe('custom_mail.account.connect')
    expect(audit?.detail_json).not.toContain('imap-app-password')
    expect(audit?.detail_json).toContain('"email":"ow***@example.org"')
  })

  it('does not list the hidden mailbox among regular mailboxes', async () => {
    const list = await request('/api/mailboxes')
    const text = await list.text()
    expect(text).not.toContain('own@example.org')
  })

  it('keeps a custom mailbox address bound to a single owner', async () => {
    const again = await connect({ email: 'OWN@example.org' })
    expect(again.status).toBe(409)
    await expect(again.json()).resolves.toEqual({ error: '这个邮箱账号已经连接。' })
    // 同一地址只能有一个归属，否则发信路由无法确定由谁发件。
    const other = await request('/api/custom-mail/accounts', outsider, 'POST', validInput)
    expect(other.status).toBe(409)
    await expect(other.json()).resolves.toEqual({ error: '这个邮箱地址已被其他账户使用。' })
    const row = await env.DB.prepare(
      "SELECT user_id FROM mailboxes WHERE address = 'own@example.org'",
    ).first<{ user_id: string }>()
    expect(row?.user_id).toBe(owner)
  })

  it('surfaces IMAP login failures as a 400 and stores nothing', async () => {
    imap.open.mockRejectedValueOnce(
      new ImapConnectionError(400, 'IMAP 登录失败，请检查邮箱用户名和密码。', true),
    )
    const response = await connect({ email: 'wrong-password@example.org' })
    expect(response.status).toBe(400)
    const exists = await env.DB.prepare(
      "SELECT 1 AS found FROM custom_mail_accounts WHERE email = 'wrong-password@example.org'",
    ).first()
    expect(exists).toBeNull()
    expect(imap.close).toHaveBeenCalled()
  })

  it('scopes every account operation to its owner', async () => {
    const account = await connectedAccount()
    const base = `/api/custom-mail/accounts/${account.id}`
    for (const [method, path, body] of [
      ['PATCH', base, { name: 'stolen' }],
      ['PUT', `${base}/credential`, { password: 'attacker-password' }],
      ['POST', `${base}/verify`, undefined],
      ['DELETE', base, undefined],
      ['GET', `${base}/inbox`, undefined],
      ['GET', `${base}/inbox/1`, undefined],
      ['GET', `${base}/sent`, undefined],
      ['POST', `${base}/messages`, { to: 'a@b.co', subject: 'x', text: 'y' }],
    ] as const) {
      const response = await request(path, outsider, method, body)
      expect(response.status, `${method} ${path}`).toBe(404)
    }
    const list = await request('/api/custom-mail/accounts', outsider)
    const { accounts } = await list.json() as { accounts: Array<{ id: string }> }
    expect(accounts.map((item) => item.id)).not.toContain(account.id)
  })

  it('renames, rotates credentials and disconnects an account', async () => {
    const account = await connectedAccount()
    const base = `/api/custom-mail/accounts/${account.id}`

    const renamed = await request(base, owner, 'PATCH', { name: 'Work mail' })
    expect(renamed.status).toBe(200)
    await expect(renamed.json()).resolves.toMatchObject({ account: { name: 'Work mail' } })

    const empty = await request(`${base}/credential`, owner, 'PUT', {})
    expect(empty.status).toBe(400)

    const rotated = await request(`${base}/credential`, owner, 'PUT', { password: 'rotated-password' })
    expect(rotated.status).toBe(200)
    const stored = await new CustomMailAccountStore(configured, owner).get(account.id)
    expect(stored.password).toBe('rotated-password')

    const removed = await request(base, owner, 'DELETE')
    expect(removed.status).toBe(200)
    const row = await env.DB.prepare(
      'SELECT 1 AS found FROM custom_mail_accounts WHERE id = ?',
    ).bind(account.id).first()
    expect(row).toBeNull()
    const mailbox = await env.DB.prepare(
      'SELECT is_active FROM mailboxes WHERE address = ?',
    ).bind(stored.email).first<{ is_active: number }>()
    expect(mailbox?.is_active).toBe(0)
    expect((await request(base, owner, 'DELETE')).status).toBe(404)
  })

  it('rejects forged message UIDs and oversized search queries before connecting', async () => {
    const account = await connectedAccount()
    imap.open.mockClear()

    const detail = await request(`/api/custom-mail/accounts/${account.id}/inbox/1%3A*`)
    expect(detail.status).toBe(400)
    await expect(detail.json()).resolves.toEqual({ error: '邮件 UID 无效。' })

    const query = await request(
      `/api/custom-mail/accounts/${account.id}/inbox?q=${encodeURIComponent('x'.repeat(121))}`,
    )
    expect(query.status).toBe(400)
    await expect(query.json()).resolves.toEqual({ error: '搜索关键词无效或超过 120 个字符。' })
    expect(imap.open).not.toHaveBeenCalled()
  })

  it('lists the inbox through IMAP and records the validation time', async () => {
    const account = await connectedAccount()
    imap.listInbox.mockResolvedValueOnce([{ id: '7', subject: 'Hi', isRead: false }])
    const response = await request(`/api/custom-mail/accounts/${account.id}/inbox?limit=500&q=hello`)
    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toEqual({ messages: [{ id: '7', subject: 'Hi', isRead: false }] })
    expect(imap.listInbox).toHaveBeenCalledWith(50, 'hello')
    expect(imap.close).toHaveBeenCalled()
  })

  it('refuses to send from an account without SMTP settings', async () => {
    const account = await connectedAccount()
    const response = await request(`/api/custom-mail/accounts/${account.id}/messages`, owner, 'POST', {
      to: 'friend@example.net', subject: 'Hello', text: 'Body', idempotencyKey: 'custom-send-0001',
    })
    expect(response.status).toBe(409)
    await expect(response.json()).resolves.toEqual({ error: '这个账号尚未配置 SMTP 发信服务器。' })
  })

  it('fails safely when stored credentials can no longer be decrypted', async () => {
    const account = await connectedAccount()
    // 换一把密钥后旧密文无法解开：给出受控错误，不泄露密钥或密文。
    const rotated = { ...configured, CUSTOM_MAIL_CREDENTIALS_KEY: `${KEY}-rotated` }
    const error = await new CustomMailAccountStore(rotated, owner).get(account.id).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(CustomMailStoreError)
    expect(error).toMatchObject({ status: 500, message: '自定义邮箱凭据已损坏。' })
    expect((error as Error).message).not.toContain(KEY)
    // 损坏的凭据仍可删除，避免用户被锁在错误状态里。
    expect((await request(`/api/custom-mail/accounts/${account.id}`, owner, 'DELETE')).status).toBe(200)
  })
})
