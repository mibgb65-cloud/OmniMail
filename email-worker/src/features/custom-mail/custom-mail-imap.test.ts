import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('cloudflare:sockets', () => ({ connect: vi.fn() }))

import { connect } from 'cloudflare:sockets'
import { CustomMailImapClient, customMailSearchCommand } from './custom-mail-imap'
import { isCustomMailMessageUid } from './custom-mail-types'

const encoder = new TextEncoder()

function stream(text: string) {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encoder.encode(text))
    },
  })
}

function scriptedSocket(replies: string, upgradedReplies = '') {
  const writes: Uint8Array[] = []
  const upgradedWrites: Uint8Array[] = []
  const readable = stream(replies)
  const upgradedReadable = stream(upgradedReplies)
  const upgradedSocket = {
    readable: upgradedReadable,
    writable: new WritableStream<Uint8Array>({
      write(value) { upgradedWrites.push(value.slice()) },
    }),
    opened: Promise.resolve({ remoteAddress: null, localAddress: null }),
    closed: Promise.resolve(),
    close: vi.fn(async () => undefined),
  }
  const socket = {
    readable,
    writable: new WritableStream<Uint8Array>({
      write(value) { writes.push(value.slice()) },
    }),
    opened: Promise.resolve({ remoteAddress: null, localAddress: null }),
    closed: Promise.resolve(),
    close: vi.fn(async () => undefined),
    startTls: vi.fn(() => upgradedSocket),
  } as unknown as Socket
  const decode = (chunks: Uint8Array[]) => new TextDecoder().decode(
    Uint8Array.from(chunks.flatMap((value) => [...value])),
  )
  return {
    socket,
    upgradedSocket,
    commands: () => decode(writes),
    upgradedCommands: () => decode(upgradedWrites),
  }
}

const messageSource = [
  'From: sender@example.com', 'To: me@example.org', 'Subject: Hello custom',
  'Content-Type: text/plain; charset=utf-8', '', 'Body text',
].join('\r\n')

const account = {
  imapHost: 'imap.example.org',
  imapPort: 993,
  imapSecurity: 'ssl' as const,
  username: 'me@example.org',
  password: 'secret"pass',
}

function duplexSocket(
  server: (command: string, tag: string) => string[] | null,
  greeting = '* OK ready',
  firstTag = 1,
) {
  let buffer = ''
  let counter = firstTag - 1
  let push: (text: string) => void = () => undefined
  const readable = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encoder.encode(`${greeting}\r\n`))
      push = (text) => controller.enqueue(encoder.encode(text))
    },
  })
  const writes: string[] = []
  const writable = new WritableStream<Uint8Array>({
    write(chunk) {
      buffer += new TextDecoder().decode(chunk)
      for (;;) {
        const end = buffer.indexOf('\r\n')
        if (end < 0) break
        const line = buffer.slice(0, end)
        buffer = buffer.slice(end + 2)
        writes.push(line)
        const tag = `A${String(++counter).padStart(4, '0')}`
        const body = server(line.slice(tag.length + 1), tag) ?? [`${tag} OK done`]
        push(`${body.join('\r\n')}\r\n`)
      }
    },
  })
  const socket = {
    readable,
    writable,
    opened: Promise.resolve({ remoteAddress: null, localAddress: null }),
    closed: Promise.resolve(),
    close: vi.fn(async () => undefined),
    startTls: vi.fn(),
  } as unknown as Socket
  return { socket, writes }
}

beforeEach(() => vi.mocked(connect).mockReset())
afterEach(() => vi.restoreAllMocks())

describe('Custom Mail IMAP helpers', () => {
  it('builds search commands without leaking control characters', () => {
    expect(customMailSearchCommand('  ')).toBe('UID SEARCH ALL')
    expect(customMailSearchCommand('release "notes"')).toBe(
      'UID SEARCH TEXT "release \\"notes\\""',
    )
    expect(customMailSearchCommand('求职')).toBe('UID SEARCH CHARSET UTF-8 TEXT "求职"')
    expect(() => customMailSearchCommand('a\r\nA0002 LOGOUT')).toThrow('无效字符')
  })

  it('accepts only canonical positive 32-bit UIDs', () => {
    expect(isCustomMailMessageUid('42')).toBe(true)
    expect(isCustomMailMessageUid('4294967295')).toBe(true)
    for (const invalid of ['', '0', '01', '-1', '1,2', '1:*', '4294967296', '1\r\nA LOGOUT', 42, null]) {
      expect(isCustomMailMessageUid(invalid)).toBe(false)
    }
  })
})

describe('Custom Mail IMAP connections', () => {
  it('connects over implicit TLS by default and quotes credentials', async () => {
    const fixture = duplexSocket(() => null)
    vi.mocked(connect).mockReturnValue(fixture.socket)
    const client = new CustomMailImapClient(account)

    await client.open()
    await client.test()
    await client.close()

    expect(connect).toHaveBeenCalledWith(
      { hostname: 'imap.example.org', port: 993 },
      { secureTransport: 'on', allowHalfOpen: false },
    )
    expect(fixture.writes).toEqual([
      'A0001 CAPABILITY',
      'A0002 LOGIN "me@example.org" "secret\\"pass"',
      'A0003 EXAMINE INBOX',
      'A0004 LOGOUT',
    ])
  })

  it('upgrades a plaintext connection with STARTTLS before logging in', async () => {
    const plain = scriptedSocket('* OK ready\r\nA0001 OK begin TLS\r\n')
    const secure = duplexSocket(() => null, '* OK TLS ready', 2)
    plain.upgradedSocket.readable = secure.socket.readable
    plain.upgradedSocket.writable = secure.socket.writable
    vi.mocked(connect).mockReturnValue(plain.socket)
    const client = new CustomMailImapClient({ ...account, imapPort: 143, imapSecurity: 'starttls' })

    await client.open()

    expect(connect).toHaveBeenCalledWith(
      { hostname: 'imap.example.org', port: 143 },
      { secureTransport: 'starttls', allowHalfOpen: false },
    )
    expect(plain.commands()).toBe('A0001 STARTTLS\r\n')
    expect(plain.socket.startTls).toHaveBeenCalledTimes(1)
    // 凭据只能出现在升级后的加密通道上。
    expect(plain.commands()).not.toContain('LOGIN')
    expect(secure.writes).toEqual([
      'A0002 CAPABILITY',
      'A0003 LOGIN "me@example.org" "secret\\"pass"',
    ])
    await client.close()
    expect(secure.writes.at(-1)).toBe('A0004 LOGOUT')
  })

  it('fails without sending credentials when the server rejects STARTTLS', async () => {
    const plain = scriptedSocket('* OK ready\r\nA0001 BAD no TLS here\r\n')
    vi.mocked(connect).mockReturnValue(plain.socket)
    const client = new CustomMailImapClient({ ...account, imapPort: 143, imapSecurity: 'starttls' })

    await expect(client.open()).rejects.toMatchObject({
      status: 502,
      message: 'IMAP 命令失败。',
    })
    expect(plain.socket.startTls).not.toHaveBeenCalled()
    expect(plain.commands()).not.toContain('LOGIN')
  })

  it('maps a rejected login to a credential error without echoing the password', async () => {
    const fixture = duplexSocket((command, tag) => (
      command.startsWith('LOGIN') ? [`${tag} NO [AUTHENTICATIONFAILED] bad`] : null
    ))
    vi.mocked(connect).mockReturnValue(fixture.socket)
    const client = new CustomMailImapClient(account)

    const error = await client.open().catch((e: Error) => e)

    expect(error).toMatchObject({ status: 400 })
    expect((error as Error).message).toBe('IMAP 登录失败，请检查邮箱用户名和密码。')
    expect((error as Error).message).not.toContain('secret')
  })

  it('lists the newest messages from INBOX in descending UID order', async () => {
    const fixture = duplexSocket((command, tag) => {
      if (command.startsWith('UID SEARCH')) return ['* SEARCH 3 7 12', `${tag} OK SEARCH`]
      if (command.startsWith('UID FETCH')) {
        expect(command).toBe('UID FETCH 3,7,12 (UID FLAGS BODY.PEEK[]<0.65536>)')
        const size = encoder.encode(messageSource).byteLength
        return [
          `* 3 FETCH (UID 12 FLAGS (\\Seen) BODY[]<0> {${size}}`, messageSource, ')',
          `* 1 FETCH (UID 3 FLAGS () BODY[]<0> {${size}}`, messageSource, ')',
          `${tag} OK FETCH`,
        ]
      }
      return null
    })
    vi.mocked(connect).mockReturnValue(fixture.socket)
    const client = new CustomMailImapClient(account)

    await client.open()
    const messages = await client.listInbox(20)
    await client.close()

    expect(messages.map((message) => [message.id, message.isRead])).toEqual([['12', true], ['3', false]])
    expect(messages[0]).toMatchObject({ subject: 'Hello custom', html: '' })
    expect(fixture.writes).toContain('A0003 EXAMINE INBOX')
  })

  it('marks an unread message as Seen after reading it and rejects forged UIDs', async () => {
    const size = encoder.encode(messageSource).byteLength
    const fixture = duplexSocket((command, tag) => {
      if (command.startsWith('UID FETCH')) {
        return [
          `* 1 FETCH (UID 42 FLAGS () BODY[]<0> {${size}}`, messageSource, ')', `${tag} OK FETCH`,
        ]
      }
      return null
    })
    vi.mocked(connect).mockReturnValue(fixture.socket)
    const client = new CustomMailImapClient(account)

    await client.open()
    const message = await client.getMessage('42')
    await expect(client.getMessage('1:*')).rejects.toMatchObject({ status: 400 })
    await client.close()

    expect(message).toMatchObject({ id: '42', body: 'Body text', isRead: true })
    expect(fixture.writes).toContain('A0005 UID STORE 42 +FLAGS.SILENT (\\Seen)')
    expect(fixture.writes.join('\n')).not.toContain('UID FETCH 1:*')
  })

  it('reports a missing message when the server returns no matching literal', async () => {
    const fixture = duplexSocket((command, tag) => (
      command.startsWith('UID FETCH') ? [`${tag} OK FETCH`] : null
    ))
    vi.mocked(connect).mockReturnValue(fixture.socket)
    const client = new CustomMailImapClient(account)

    await client.open()
    await expect(client.getMessage('99')).rejects.toMatchObject({ status: 404 })
    await client.close()
  })
})
