import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createICloudAccount,
  createICloudAlias,
  getICloudMessage,
  listICloudInbox,
  previewICloudAlias,
  updateICloudAccountName,
} from './icloud-api'
import { ICloudRemoteError } from './icloud-apple'
import { ICloudAccountStore } from './icloud-store'
import type { ICloudAccount, ICloudMessage } from './icloud-types'
import type { Env, SessionUser } from '../../app/types'

const imap = vi.hoisted(() => ({
  open: vi.fn(async () => undefined),
  test: vi.fn(async () => undefined),
  close: vi.fn(async () => undefined),
  listInbox: vi.fn<() => Promise<ICloudMessage[]>>(),
  listJunk: vi.fn<() => Promise<{ uidValidity: number; messages: ICloudMessage[] }>>(),
  getJunkMessage: vi.fn<() => Promise<ICloudMessage>>(),
}))

vi.mock('./icloud-imap', () => ({
  ICloudImapClient: class {
    open = imap.open
    test = imap.test
    close = imap.close
    listInbox = imap.listInbox
    listJunk = imap.listJunk
    getJunkMessage = imap.getJunkMessage
  },
}))
vi.mock('../../shared/audit/audit', () => ({ writeAudit: vi.fn(async () => undefined) }))

const user = {
  id: 'user-1',
  email: 'user@example.com',
  displayName: 'User',
  role: 'user',
  mailboxLimit: 1,
  storageQuotaBytes: 1024,
  storageUsedBytes: 0,
  canCreateMailboxes: false,
  canReply: false,
  canTranslate: false,
  temporaryExpiresAt: null,
} satisfies SessionUser

function request(body: unknown): Request {
  return new Request('https://mail.example.com/api/icloud/accounts', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

describe('iCloud Junk API contract', () => {
  const env = { ICLOUD_CREDENTIALS_KEY: 'key-that-is-at-least-thirty-two-characters' } as Env
  const account = {
    id: 'icloud-1', userId: user.id, icloudEmail: 'test@icloud.com',
    appPassword: 'test-placeholder', cookies: { session: 'unused' },
  } as ICloudAccount
  const message: ICloudMessage = {
    id: '42', from: '', to: 'alias@icloud.com', subject: 'Test code', date: '',
    preview: '', body: 'Test code 123456', html: '', isRead: false,
  }
  const list = (query: string) => listICloudInbox(env, user, new Request(`https://mail.example.com/api/icloud/inbox?accountId=icloud-1&${query}`))
  const detail = (uid: string, query: string) => getICloudMessage(
    env, user, uid, new Request(`https://mail.example.com/api/icloud/inbox/${uid}?accountId=icloud-1&${query}`),
  )

  beforeEach(() => {
    vi.clearAllMocks()
    vi.spyOn(ICloudAccountStore.prototype, 'get').mockResolvedValue(account)
    imap.open.mockResolvedValue(undefined)
    imap.listInbox.mockResolvedValue([])
    imap.listJunk.mockResolvedValue({ uidValidity: 908, messages: [message] })
    imap.getJunkMessage.mockResolvedValue(message)
  })
  afterEach(() => vi.restoreAllMocks())

  it('keeps the default Inbox response and returns a read-only Junk snapshot only on request', async () => {
    const inbox = await list('')
    expect(inbox.status).toBe(200)
    await expect(inbox.json()).resolves.toEqual({ messages: [], method: 'imap' })
    expect(imap.listJunk).not.toHaveBeenCalled()

    const junk = await list('folder=junk&alias=alias%40icloud.com&q=code&limit=999&days=999')
    expect(junk.headers.get('Cache-Control')).toBe('private, no-store')
    await expect(junk.json()).resolves.toEqual({ messages: [message], method: 'imap', uidValidity: 908 })
    expect(imap.listJunk).toHaveBeenCalledWith(50, 365, 'code', 'alias@icloud.com')

    const opened = await detail('42', 'folder=junk&uidValidity=908')
    await expect(opened.json()).resolves.toEqual({ message })
    expect(imap.getJunkMessage).toHaveBeenCalledWith('42', 908)
  })

  it('rejects invalid folder, search, UID and version before touching IMAP', async () => {
    expect((await list('folder=Trash')).status).toBe(400)
    expect((await list('folder=inbox&folder=junk')).status).toBe(400)
    expect((await list('folder=junk&q=bad%00query')).status).toBe(400)
    expect((await list('folder=junk&alias=invalid')).status).toBe(400)
    expect((await detail('4294967296', 'folder=junk&uidValidity=908')).status).toBe(400)
    expect((await detail('42', 'folder=junk')).status).toBe(400)
    expect((await detail('42', 'uidValidity=908')).status).toBe(400)
    expect(imap.open).not.toHaveBeenCalled()
  })

  it('requires an app-specific password and does not use cookies for Junk failures', async () => {
    const cookiesRequest = vi.spyOn(globalThis, 'fetch')
    vi.mocked(ICloudAccountStore.prototype.get).mockResolvedValueOnce({ ...account, appPassword: '' })
    const missing = await list('folder=junk')
    expect(missing.status).toBe(400)
    await expect(missing.json()).resolves.toEqual({ error: '查看垃圾邮件需要先配置应用专用密码。' })
    expect(imap.open).not.toHaveBeenCalled()

    imap.listJunk.mockRejectedValueOnce(new ICloudRemoteError(404, 'iCloud 垃圾邮件文件夹不可用。'))
    expect((await list('folder=junk')).status).toBe(404)
    imap.getJunkMessage.mockRejectedValueOnce(new ICloudRemoteError(409, 'iCloud 垃圾邮件文件夹已变化，请刷新列表后重试。'))
    expect((await detail('42', 'folder=junk&uidValidity=908')).status).toBe(409)
    expect(imap.listInbox).not.toHaveBeenCalled()
    expect(cookiesRequest).not.toHaveBeenCalled()
    expect(imap.close).toHaveBeenCalledTimes(2)
  })
})

describe('iCloud account API validation', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    imap.open.mockResolvedValue(undefined)
    imap.test.mockResolvedValue(undefined)
    imap.close.mockResolvedValue(undefined)
  })

  it('rejects malformed inputs before making an Apple request', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch')
    const response = await createICloudAccount(
      { ICLOUD_CREDENTIALS_KEY: 'key-that-is-at-least-thirty-two-characters' } as Env,
      user,
      request({ name: '', cookies: 'not-a-cookie' }),
      '192.0.2.1',
    )

    expect(response.status).toBe(400)
    await expect(response.json()).resolves.toEqual({
      error: '账号名称需要在 1–80 个字符之间。',
    })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('requires a global or dedicated credential encryption key', async () => {
    const response = await createICloudAccount(
      {} as Env,
      user,
      request({ name: 'Personal', cookies: 'session=value' }),
      '192.0.2.1',
    )

    expect(response.status).toBe(503)
    await expect(response.json()).resolves.toEqual({
      error: 'iCloud 功能尚未配置 MAIL_CREDENTIALS_KEY 或 ICLOUD_CREDENTIALS_KEY。',
    })
  })

  it('rejects incomplete optional IMAP credentials before making an Apple request', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch')
    const response = await createICloudAccount(
      { ICLOUD_CREDENTIALS_KEY: 'key-that-is-at-least-thirty-two-characters' } as Env,
      user,
      request({
        name: 'Personal',
        cookies: 'session=value',
        icloudEmail: 'name@icloud.com',
        appPassword: '',
      }),
      '192.0.2.1',
    )

    expect(response.status).toBe(400)
    await expect(response.json()).resolves.toEqual({
      error: '请填写有效的 iCloud 邮箱和应用专用密码。',
    })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('accepts a primary-mail-only account without requiring cookies', async () => {
    const statements: Array<{ sql: string; values: unknown[] }> = []
    const fetchMock = vi.spyOn(globalThis, 'fetch')
    const env = {
      ICLOUD_CREDENTIALS_KEY: 'key-that-is-at-least-thirty-two-characters',
      DB: {
        prepare: vi.fn((sql: string) => ({
          bind: (...values: unknown[]) => ({
            run: async () => {
              statements.push({ sql, values })
              return { meta: { changes: 1 } }
            },
          }),
        })),
      },
    } as unknown as Env

    const response = await createICloudAccount(
      env,
      user,
      request({
        name: 'Primary mail',
        cookies: '',
        icloudEmail: 'owner@icloud.com',
        appPassword: 'xxxx-xxxx-xxxx-xxxx',
      }),
      '192.0.2.1',
    )

    expect(response.status).toBe(201)
    await expect(response.json()).resolves.toMatchObject({
      account: {
        name: 'Primary mail',
        realEmail: 'owner@icloud.com',
        icloudEmail: 'owner@icloud.com',
        status: 'active',
        hasCookies: false,
        hasAppPassword: true,
      },
    })
    expect(fetchMock).not.toHaveBeenCalled()
    expect(imap.test).toHaveBeenCalledOnce()
    expect(imap.close).toHaveBeenCalledOnce()
    expect(statements.some(({ sql }) => sql.includes('INSERT INTO icloud_accounts'))).toBe(true)
  })

  it('requires either cookies or complete primary-mail credentials', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch')
    const response = await createICloudAccount(
      { ICLOUD_CREDENTIALS_KEY: 'key-that-is-at-least-thirty-two-characters' } as Env,
      user,
      request({ name: 'Personal', cookies: '', icloudEmail: '', appPassword: '' }),
      '192.0.2.1',
    )

    expect(response.status).toBe(400)
    await expect(response.json()).resolves.toEqual({
      error: '请至少配置 iCloud Cookie，或填写主邮箱和应用专用密码。',
    })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('rejects an empty account display name before accessing storage', async () => {
    const response = await updateICloudAccountName(
      { ICLOUD_CREDENTIALS_KEY: 'key-that-is-at-least-thirty-two-characters' } as Env,
      user,
      'icloud-1',
      new Request('https://mail.example.com/api/icloud/accounts/icloud-1', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: '   ' }),
      }),
      '192.0.2.1',
    )

    expect(response.status).toBe(400)
    await expect(response.json()).resolves.toEqual({
      error: '账号名称需要在 1–80 个字符之间。',
    })
  })

  it('requires an account when previewing a Hide My Email address', async () => {
    const response = await previewICloudAlias(
      { ICLOUD_CREDENTIALS_KEY: 'key-that-is-at-least-thirty-two-characters' } as Env,
      user,
      request({ accountId: '' }),
    )

    expect(response.status).toBe(400)
    await expect(response.json()).resolves.toEqual({ error: '隐藏邮箱参数无效。' })
  })

  it('requires a matching preview identity when reserving a suggested address', async () => {
    const response = await createICloudAlias(
      { ICLOUD_CREDENTIALS_KEY: 'key-that-is-at-least-thirty-two-characters' } as Env,
      user,
      request({ accountId: 'icloud-1', email: 'preview@icloud.com' }),
      '192.0.2.1',
    )

    expect(response.status).toBe(400)
    await expect(response.json()).resolves.toEqual({ error: '隐藏邮箱参数无效。' })
  })

  it('rejects an account without iCloud+ or Hide My Email access without storing it', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(
      JSON.stringify({ webservices: {} }),
      { status: 200 },
    ))
    const prepare = vi.fn()
    const env = {
      DB: { prepare },
      ICLOUD_CREDENTIALS_KEY: 'key-that-is-at-least-thirty-two-characters',
    } as unknown as Env
    const response = await createICloudAccount(
      env,
      user,
      request({ name: 'Personal', cookies: 'session=value' }),
      '192.0.2.1',
    )

    await expect(response.json()).resolves.toEqual({
      error: 'iCloud Cookie 已失效，或账号未开通 iCloud+、没有 Hide My Email 权限。',
    })
    expect(response.status).toBe(422)
    expect(prepare).not.toHaveBeenCalled()
  })
})
