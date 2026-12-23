import { validEmail } from '../../shared/http/api-helpers'
import { ImapConnectionError } from '../../platform/imap/imap-errors'
import { customMailCredentialsReady } from './custom-mail-credentials'
import { CustomMailSmtpError } from './custom-mail-smtp'
import { CustomMailStoreError } from './custom-mail-store'
import type { CustomMailSecurity } from './custom-mail-types'
import type { Env } from '../../app/types'

const MAX_PASSWORD_BYTES = 512

export function privateJson(body: unknown, status = 200): Response {
  return Response.json(body, {
    status,
    headers: { 'Cache-Control': 'private, no-store' },
  })
}

export function maskedEmail(email: string): string {
  const [local, domain] = email.split('@')
  return domain ? `${local.slice(0, 2)}***@${domain}` : local
}

export async function jsonBody(request: Request): Promise<Record<string, unknown>> {
  try {
    const body = await request.json<unknown>()
    if (!body || Array.isArray(body) || typeof body !== 'object') throw new Error()
    return body as Record<string, unknown>
  } catch {
    throw new CustomMailStoreError(400, '请求体必须是 JSON 对象。')
  }
}

export function nameField(value: unknown): string {
  const name = typeof value === 'string' ? value.trim() : ''
  if (!name || name.length > 60 || /[\r\n\0]/.test(name)) {
    throw new CustomMailStoreError(400, '账号名称需要为 1–60 个字符。')
  }
  return name
}

export function emailField(value: unknown): string {
  const email = typeof value === 'string' ? value.trim().toLowerCase() : ''
  if (!validEmail(email) || email.length > 254 || /[\r\n\0]/.test(email)) {
    throw new CustomMailStoreError(400, '请填写完整的邮箱地址。')
  }
  return email
}

export function hostField(value: unknown, label: string): string {
  const host = typeof value === 'string' ? value.trim().toLowerCase() : ''
  if (!host || host.length > 253 || /[\s/@\r\n\0]/.test(host)) {
    throw new CustomMailStoreError(400, `${label}主机地址无效。`)
  }
  return host
}

export function portField(value: unknown, fallback: number, label: string): number {
  if (value === undefined || value === null || value === '') return fallback
  const port = Number(value)
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new CustomMailStoreError(400, `${label}端口需要在 1–65535 之间。`)
  }
  return port
}

export function securityField(value: unknown, fallback: CustomMailSecurity): CustomMailSecurity {
  if (value === undefined || value === null || value === '') return fallback
  if (value === 'ssl' || value === 'starttls' || value === 'none') return value
  throw new CustomMailStoreError(400, '加密方式必须是 ssl、starttls 或 none。')
}

export function secretField(value: unknown, label: string, allowEmpty = false): string {
  const secret = typeof value === 'string' ? value : ''
  if (!secret && allowEmpty) return ''
  const size = new TextEncoder().encode(secret).byteLength
  if (size < 1 || size > MAX_PASSWORD_BYTES || /[\r\n\0]/.test(secret)) {
    throw new CustomMailStoreError(400, `请填写有效的${label}。`)
  }
  return secret
}

export function searchQuery(request?: Request): string {
  if (!request) return ''
  const query = (new URL(request.url).searchParams.get('q') || '').trim()
  if (query.length > 120 || /[\r\n\0]/.test(query)) {
    throw new CustomMailStoreError(400, '搜索关键词无效或超过 120 个字符。')
  }
  return query
}

export function inboxLimit(request?: Request): number {
  const value = Number(new URL(request?.url || 'http://localhost/').searchParams.get('limit') || 20)
  return Number.isInteger(value) ? Math.max(1, Math.min(50, value)) : 20
}

export function requireCustomMailEnabled(env: Env): void {
  if (!customMailCredentialsReady(env)) {
    throw new CustomMailStoreError(503, '自定义邮箱功能尚未配置。')
  }
}

export function responseError(error: unknown): Response {
  if (error instanceof CustomMailStoreError || error instanceof ImapConnectionError) {
    return Response.json({ error: error.message }, { status: error.status })
  }
  // 未分类的 SMTP 连接错误只回传受控文案，原始异常可能包含服务器响应细节。
  if (error instanceof CustomMailSmtpError) {
    return Response.json({ error: error.message }, { status: 502 })
  }
  console.error('Custom Mail request failed', {
    message: error instanceof Error ? error.message : String(error),
  })
  return Response.json({ error: '自定义邮箱暂时无法处理这个请求。' }, { status: 500 })
}
