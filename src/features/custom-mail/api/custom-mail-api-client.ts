import type {
  CustomMailAccount,
  CustomMailAccountInput,
  CustomMailMessage,
} from '../../../shared/api/api-types'

type Request = <T>(path: string, init?: RequestInit & { timeoutMs?: number }) => Promise<T>

function searchPath(path: string, query: string): string {
  const value = query.trim()
  return value ? `${path}?q=${encodeURIComponent(value)}` : path
}

function accountPath(accountId: string, suffix = ''): string {
  return `/api/custom-mail/accounts/${encodeURIComponent(accountId)}${suffix}`
}

export function createCustomMailApi(request: Request, jsonBody: (value: unknown) => string) {
  return {
    customMailAccounts: (signal?: AbortSignal) => request<{
      enabled: boolean
      accounts: CustomMailAccount[]
    }>('/api/custom-mail/accounts', { signal }),
    connectCustomMail: (input: CustomMailAccountInput) => request<{
      account: CustomMailAccount
    }>('/api/custom-mail/accounts', {
      method: 'POST',
      body: jsonBody(input),
      timeoutMs: 45_000,
    }),
    renameCustomMail: (accountId: string, name: string) => request<{
      account: CustomMailAccount
    }>(accountPath(accountId), { method: 'PATCH', body: jsonBody({ name }) }),
    updateCustomMailCredential: (
      accountId: string,
      input: { password?: string; smtpPassword?: string },
    ) => request<{ account: CustomMailAccount }>(accountPath(accountId, '/credential'), {
      method: 'PUT',
      body: jsonBody(input),
      timeoutMs: 45_000,
    }),
    verifyCustomMail: (accountId: string) => request<{ ok: true; validatedAt: string }>(
      accountPath(accountId, '/verify'),
      { method: 'POST', timeoutMs: 45_000 },
    ),
    disconnectCustomMail: (accountId: string) => request<{ ok: true }>(accountPath(accountId), {
      method: 'DELETE',
    }),
    customMailInbox: (accountId: string, query = '', signal?: AbortSignal) => request<{
      messages: CustomMailMessage[]
    }>(searchPath(accountPath(accountId, '/inbox'), query), { signal, timeoutMs: 45_000 }),
    customMailMessage: (accountId: string, uid: string, signal?: AbortSignal) => request<{
      message: CustomMailMessage
    }>(accountPath(accountId, `/inbox/${encodeURIComponent(uid)}`), {
      signal,
      timeoutMs: 45_000,
    }),
    customMailSent: (accountId: string, query = '', signal?: AbortSignal) => request<{
      messages: CustomMailMessage[]
    }>(searchPath(accountPath(accountId, '/sent'), query), { signal }),
    customMailSentMessage: (accountId: string, messageId: string, signal?: AbortSignal) => request<{
      message: CustomMailMessage
    }>(accountPath(accountId, `/sent/${encodeURIComponent(messageId)}`), { signal }),
    sendCustomMail: (accountId: string, input: {
      to: string
      subject: string
      text: string
      idempotencyKey: string
    }) => request<{ message: { id: string; status: string; providerId?: string } }>(
      accountPath(accountId, '/messages'),
      { method: 'POST', body: jsonBody(input) },
    ),
  }
}
