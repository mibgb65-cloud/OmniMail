import { describe, expect, it, vi } from 'vitest'

vi.mock('cloudflare:sockets', () => ({ connect: vi.fn() }))

import { CustomMailSmtpClient, CustomMailSmtpError, customMailSmtpEndpoint } from './custom-mail-smtp'
import { customMailSmtpConfigured } from './custom-mail-types'

const encoder = new TextEncoder()

void vi.mocked

type Reply = (line: string) => string

/**
 * 脚本化 SMTP 服务器：按收到的每行命令调用 reply，返回服务器响应文本；
 * 以 AUTH 两步为例，客户端每次 write 一行就立即得到响应。
 */
function duplexSmtp(reply: Reply, greeting = '220 smtp ready') {
  let buffer = ''
  let push: (text: string) => void = () => undefined
  const readable = new ReadableStream<Uint8Array>({
    start(controller) {
      if (greeting) controller.enqueue(encoder.encode(`${greeting}\r\n`))
      push = (text) => controller.enqueue(encoder.encode(text))
    },
  })
  const lines: string[] = []
  const writable = new WritableStream<Uint8Array>({
    write(chunk) {
      buffer += new TextDecoder().decode(chunk)
      for (;;) {
        const end = buffer.indexOf('\r\n')
        if (end < 0) break
        const line = buffer.slice(0, end)
        buffer = buffer.slice(end + 2)
        lines.push(line)
        const answer = reply(line)
        if (answer) push(answer.endsWith('\r\n') ? answer : `${answer}\r\n`)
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
  return { socket, lines }
}

const account = {
  email: 'Me@Example.org',
  smtpHost: 'smtp.example.org',
  smtpPort: 465,
  smtpSecurity: 'ssl' as const,
  smtpUsername: 'me@example.org',
  smtpPassword: 'smtp-secret',
}

const sendOptions = { to: 'friend@example.net', subject: 'Hello', text: 'Body', html: '' }

function standardReply(overrides: Partial<Record<string, string>> = {}): Reply {
  return (line) => {
    if (line === 'QUIT') return '221 bye'
    if (line.startsWith('EHLO')) return '250-smtp.example.org\r\n250 AUTH LOGIN'
    if (line === 'AUTH LOGIN') return overrides.auth ?? '334 VXNlcm5hbWU6'
    if (line === btoa('me@example.org')) return '334 UGFzc3dvcmQ6'
    if (line === btoa('smtp-secret')) return overrides.login ?? '235 authenticated'
    if (line.startsWith('MAIL FROM')) return overrides.mailFrom ?? '250 sender ok'
    if (line.startsWith('RCPT TO')) return overrides.rcptTo ?? '250 recipient ok'
    if (line === 'DATA') return overrides.data ?? '354 go ahead'
    if (line === '.') return overrides.end ?? '250 queued'
    return ''
  }
}

describe('Custom Mail SMTP endpoint', () => {
  it('derives the message id domain from the mailbox address and keeps the chosen security', () => {
    expect(customMailSmtpEndpoint(account)).toEqual({
      host: 'smtp.example.org',
      port: 465,
      serviceLabel: '自定义邮箱',
      credentialLabel: 'SMTP 用户名和密码',
      messageIdDomain: 'Example.org',
      auth: 'login',
      security: 'ssl',
    })
  })

  it('treats an empty SMTP host as sending disabled', () => {
    expect(customMailSmtpConfigured({ smtpHost: 'smtp.example.org' })).toBe(true)
    expect(customMailSmtpConfigured({ smtpHost: '' })).toBe(false)
  })
})

describe('Custom Mail SMTP client', () => {
  it('authenticates with AUTH LOGIN over implicit TLS and sends the message', async () => {
    const server = duplexSmtp(standardReply())
    const factory = vi.fn(() => server.socket) as never
    const client = new CustomMailSmtpClient(account, factory)

    await client.open()
    const id = await client.send(sendOptions)
    await client.close()

    expect(id).toMatch(/^smtp:.+@Example\.org$/)
    expect(factory).toHaveBeenCalledWith(
      { hostname: 'smtp.example.org', port: 465 },
      { secureTransport: 'on', allowHalfOpen: false },
    )
    expect(server.lines.slice(0, 7)).toEqual([
      'EHLO omnimail.invalid',
      'AUTH LOGIN',
      btoa('me@example.org'),
      btoa('smtp-secret'),
      'MAIL FROM:<me@example.org>',
      'RCPT TO:<friend@example.net>',
      'DATA',
    ])
    const raw = server.lines.join('\n')
    expect(raw).toContain('From: <me@example.org>')
    expect(raw).toContain('Subject: Hello')
    expect(raw).not.toContain('smtp-secret')
  })

  it('upgrades with STARTTLS and repeats EHLO before any credentials are sent', async () => {
    const plain = duplexSmtp((line) => {
      if (line.startsWith('EHLO')) return '250-smtp.example.org\r\n250 STARTTLS'
      if (line === 'STARTTLS') return '220 ready to start TLS'
      return ''
    })
    // 升级后的通道不会再发 220 greeting，客户端直接发 EHLO。
    const secure = duplexSmtp(standardReply(), '')
    plain.socket.startTls = vi.fn(() => secure.socket)
    const factory = vi.fn(() => plain.socket) as never
    const client = new CustomMailSmtpClient(
      { ...account, smtpPort: 587, smtpSecurity: 'starttls' }, factory,
    )

    await client.open()

    expect(factory).toHaveBeenCalledWith(
      { hostname: 'smtp.example.org', port: 587 },
      { secureTransport: 'starttls', allowHalfOpen: false },
    )
    expect(plain.lines).toEqual(['EHLO omnimail.invalid', 'STARTTLS'])
    expect(plain.lines.join('\n')).not.toContain('AUTH')
    expect(plain.socket.startTls).toHaveBeenCalledTimes(1)
    expect(secure.lines.slice(0, 2)).toEqual(['EHLO omnimail.invalid', 'AUTH LOGIN'])
    await client.close()
  })

  it('never sends credentials when the server refuses STARTTLS', async () => {
    const plain = duplexSmtp((line) => {
      if (line.startsWith('EHLO')) return '250 hello'
      if (line === 'STARTTLS') return '454 TLS not available'
      return ''
    })
    const factory = vi.fn(() => plain.socket) as never
    const client = new CustomMailSmtpClient(
      { ...account, smtpPort: 587, smtpSecurity: 'starttls' }, factory,
    )

    const error = await client.open().catch((e: unknown) => e)

    expect(error).toBeInstanceOf(CustomMailSmtpError)
    expect((error as CustomMailSmtpError).message).toBe('自定义邮箱 SMTP STARTTLS 失败。')
    expect((error as CustomMailSmtpError).retryable).toBe(true)
    expect(plain.socket.startTls).not.toHaveBeenCalled()
    expect(plain.lines.join('\n')).not.toContain('AUTH')
  })

  it('flags rejected credentials as a non-retryable credential failure', async () => {
    const server = duplexSmtp(standardReply({ login: '535 authentication failed' }))
    const client = new CustomMailSmtpClient(account, (() => server.socket) as never)

    const error = await client.open().catch((e: unknown) => e)

    expect(error).toBeInstanceOf(CustomMailSmtpError)
    expect(error).toMatchObject({
      message: 'SMTP 登录失败，请检查SMTP 用户名和密码。',
      retryable: false,
      credentialFailure: true,
    })
    expect((error as Error).message).not.toContain('smtp-secret')
  })

  it('rejects addresses that could inject SMTP commands', async () => {
    const server = duplexSmtp(standardReply())
    const client = new CustomMailSmtpClient(account, (() => server.socket) as never)

    await client.open()
    const error = await client.send({ ...sendOptions, to: 'a@b.net>\r\nRCPT TO:<x@y.z' })
      .catch((e: unknown) => e)

    expect(error).toMatchObject({ message: '发件或收件地址包含无效字符。', retryable: false })
    expect(server.lines.some((line) => line.startsWith('RCPT'))).toBe(false)
  })

  it('keeps the login usable when the sender address is refused', async () => {
    const server = duplexSmtp(standardReply({ mailFrom: '550 sender denied' }))
    const client = new CustomMailSmtpClient(account, (() => server.socket) as never)

    await client.open()
    const error = await client.send(sendOptions).catch((e: unknown) => e)

    expect(error).toMatchObject({ message: 'SMTP 服务拒绝了发件地址。', deliveryUncertain: false })
  })

  it('reports a refused message body as a definite failure', async () => {
    const server = duplexSmtp(standardReply({ end: '421 service shutting down' }))
    const client = new CustomMailSmtpClient(account, (() => server.socket) as never)

    await client.open()
    const error = await client.send(sendOptions).catch((e: unknown) => e)

    expect(error).toBeInstanceOf(CustomMailSmtpError)
    expect(error).toMatchObject({ message: 'SMTP 服务拒绝了邮件内容。', deliveryUncertain: false })
  })
})
