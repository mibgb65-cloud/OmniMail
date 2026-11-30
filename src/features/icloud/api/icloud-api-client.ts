import type { ICloudAccount, ICloudAlias, ICloudHost, ICloudMessage } from '../../../shared/api/api-types'
import type { ICloudInboxSnapshot, ICloudMailFolder, ICloudMessageLocation } from '../model/icloudMailCache'

type Request = <T>(path: string, init?: RequestInit) => Promise<T>

export function createICloudApi(request: Request, jsonBody: (value: unknown) => string) {
  return {
    iCloudAccounts: (signal?: AbortSignal) => request<{ accounts: ICloudAccount[] }>(
      '/api/icloud/accounts', { signal },
    ),
    createICloudAccount: (input: {
      name: string
      host: ICloudHost
      cookies: string
      icloudEmail?: string
      appPassword?: string
    }) => (
      request<{ account: ICloudAccount }>('/api/icloud/accounts', {
        method: 'POST', body: jsonBody(input),
      })
    ),
    updateICloudAccountName: (id: string, name: string) => request<{ ok: true; name: string }>(
      `/api/icloud/accounts/${encodeURIComponent(id)}`,
      { method: 'PATCH', body: jsonBody({ name }) },
    ),
    deleteICloudAccount: (id: string) => request<{ ok: true }>(
      `/api/icloud/accounts/${encodeURIComponent(id)}`,
      { method: 'DELETE' },
    ),
    updateICloudCookies: (id: string, cookies: string) => request<{ account: ICloudAccount }>(
      `/api/icloud/accounts/${encodeURIComponent(id)}/cookies`,
      { method: 'PUT', body: jsonBody({ cookies }) },
    ),
    updateICloudAppPassword: (id: string, icloudEmail: string, appPassword: string) => (
      request<{ ok: true; icloudEmail: string }>(
        `/api/icloud/accounts/${encodeURIComponent(id)}/app-password`,
        { method: 'PUT', body: jsonBody({ icloudEmail, appPassword }) },
      )
    ),
    iCloudAliases: (accountId: string, signal?: AbortSignal) => request<{ aliases: ICloudAlias[] }>(
      `/api/icloud/aliases?accountId=${encodeURIComponent(accountId)}`,
      { signal },
    ),
    previewICloudAlias: (accountId: string) => request<{ email: string; previewId: string }>(
      '/api/icloud/aliases/preview',
      { method: 'POST', body: jsonBody({ accountId }) },
    ),
    createICloudAlias: (
      accountId: string,
      label: string,
      email?: string,
      previewId?: string,
    ) => request<{
      alias: Pick<ICloudAlias, 'email' | 'label' | 'createdAt'>
    }>(
      '/api/icloud/aliases',
      { method: 'POST', body: jsonBody({ accountId, label, email, previewId }) },
    ),
    updateICloudAlias: (
      anonymousId: string,
      accountId: string,
      action: 'deactivate' | 'reactivate',
    ) => request<{ ok: true }>(`/api/icloud/aliases/${encodeURIComponent(anonymousId)}`, {
      method: 'PATCH', body: jsonBody({ accountId, action }),
    }),
    deleteICloudAlias: (anonymousId: string, accountId: string) => request<{ ok: true }>(
      `/api/icloud/aliases/${encodeURIComponent(anonymousId)}`,
      { method: 'DELETE', body: jsonBody({ accountId }) },
    ),
    iCloudInbox: (accountId: string, folder: ICloudMailFolder, alias: string, query: string, signal?: AbortSignal) => {
      const search = new URLSearchParams({ accountId, limit: '20', days: '7' })
      if (folder === 'junk') search.set('folder', folder)
      if (alias) search.set('alias', alias)
      if (query) search.set('q', query)
      return request<ICloudInboxSnapshot>(`/api/icloud/inbox?${search}`, { signal })
    },
    iCloudMessage: (accountId: string, uid: string, location: ICloudMessageLocation, signal?: AbortSignal) => {
      const search = new URLSearchParams({ accountId })
      if (location.folder === 'junk') {
        search.set('folder', location.folder)
        search.set('uidValidity', String(location.uidValidity))
      }
      return request<{ message: ICloudMessage }>(
        `/api/icloud/inbox/${encodeURIComponent(uid)}?${search}`,
        { signal },
      )
    },
  }
}
