import type {
  AppConfig,
  GmailAccount,
  GmailMessageDetail,
  GmailMessageSummary,
  ICloudAccount,
  CustomMailAccount,
  CustomMailMessage,
  LinuxDoMailAccount,
  LinuxDoMailMessage,
  MicrosoftAccount,
  MicrosoftFolder,
  MicrosoftMessageDetail,
  MicrosoftMessageSummary,
  NaverMailAccount,
  NaverMailMessageDetail,
  NaverMailMessageSummary,
  QqMailAccount,
  QqMailMessageDetail,
  QqMailMessageSummary,
  YandexMailAccount,
  YandexMailMessageDetail,
  YandexMailMessageSummary,
} from '../../src/shared/api/api-types'
import {
  getIndexedSourceAdapter,
  INDEXED_SOURCE_IDS,
  type IndexedMailSourceId,
  type IndexedMessageDetail,
  type IndexedMessageSummary,
  type MailSourceFolder,
  type MailSourceDescriptor,
  type MailSourceId,
  normalizeIndexedAccounts,
  normalizeIndexedMessage,
  normalizeIndexedMessageDetail,
} from './mail-source'

type AuthenticatedRequest = (path: string, init?: RequestInit) => Promise<unknown>

export const INDEXED_SOURCE_SCOPES = [
  'mail-notifications:read',
  'messages:send',
  'drafts:read',
  'drafts:write',
  'gmail:accounts:read',
  'gmail:messages:read',
  'gmail:attachments:read',
  'gmail:sync',
  'qq-mail:accounts:read',
  'qq-mail:messages:read',
  'qq-mail:attachments:read',
  'qq-mail:sync',
  'qq-mail:messages:send',
  'microsoft:accounts:read',
  'microsoft:messages:read',
  'microsoft:attachments:read',
  'microsoft:folders:read',
  'microsoft:sync',
  'naver-mail:accounts:read',
  'naver-mail:messages:read',
  'naver-mail:attachments:read',
  'naver-mail:sync',
  'yandex-mail:accounts:read',
  'yandex-mail:messages:read',
  'yandex-mail:attachments:read',
  'yandex-mail:sync',
  'linuxdo-mail:account:read',
  'linuxdo-mail:messages:read',
  'linuxdo-mail:messages:send',
] as const

// 自定义邮箱是较新的来源：旧扩展授权里没有这两个 scope，
// 因此它们不参与「已授权」判定，否则升级扩展会让既有授权整体失效。
export const CUSTOM_MAIL_SOURCE_SCOPES = [
  'custom-mail:accounts:read', 'custom-mail:messages:read',
] as const

export const LINUX_DO_SOURCE_SCOPES = [
  'linuxdo-mail:account:read', 'linuxdo-mail:messages:read',
] as const

const SOURCE_READ_SCOPES: Record<IndexedMailSourceId, readonly string[]> = {
  gmail: ['gmail:accounts:read', 'gmail:messages:read'],
  microsoft: ['microsoft:accounts:read', 'microsoft:messages:read'],
  qq: ['qq-mail:accounts:read', 'qq-mail:messages:read'],
  naver: ['naver-mail:accounts:read', 'naver-mail:messages:read'],
  yandex: ['yandex-mail:accounts:read', 'yandex-mail:messages:read'],
  linuxdo: ['linuxdo-mail:account:read', 'linuxdo-mail:messages:read'],
  custom: ['custom-mail:accounts:read', 'custom-mail:messages:read'],
}

const SOURCE_SCOPES: Record<IndexedMailSourceId, readonly string[]> = {
  gmail: [...SOURCE_READ_SCOPES.gmail, 'gmail:attachments:read', 'gmail:sync'],
  microsoft: [
    ...SOURCE_READ_SCOPES.microsoft,
    'microsoft:attachments:read', 'microsoft:folders:read', 'microsoft:sync',
  ],
  qq: [
    ...SOURCE_READ_SCOPES.qq,
    'qq-mail:attachments:read', 'qq-mail:sync', 'qq-mail:messages:send',
  ],
  naver: [...SOURCE_READ_SCOPES.naver, 'naver-mail:attachments:read', 'naver-mail:sync'],
  yandex: [...SOURCE_READ_SCOPES.yandex, 'yandex-mail:attachments:read', 'yandex-mail:sync'],
  linuxdo: [...SOURCE_READ_SCOPES.linuxdo, 'linuxdo-mail:messages:send'],
  custom: [...CUSTOM_MAIL_SOURCE_SCOPES],
}

export function hasIndexedSourceScopes(scopes: string[] | undefined): boolean {
  return INDEXED_SOURCE_SCOPES.every((scope) => scopes?.includes(scope))
}

function hasSourceScopes(
  scopes: string[] | undefined,
  source: IndexedMailSourceId,
): boolean {
  return SOURCE_SCOPES[source].every((scope) => scopes?.includes(scope))
}

function hasSourceReadScopes(
  scopes: string[] | undefined,
  source: IndexedMailSourceId,
): boolean {
  return SOURCE_READ_SCOPES[source].every((scope) => scopes?.includes(scope))
}

function sourceCapabilities(scopes: string[] | undefined, source: IndexedMailSourceId) {
  const prefix = source === 'qq' ? 'qq-mail'
    : source === 'linuxdo' ? 'linuxdo-mail'
    : source === 'custom' ? 'custom-mail' : source
  const localImap = source === 'linuxdo' || source === 'custom'
  return {
    attachments: !localImap && Boolean(scopes?.includes(`${prefix}:attachments:read`)),
    folders: source === 'microsoft' && Boolean(scopes?.includes('microsoft:folders:read')),
    reply: source === 'qq' && Boolean(scopes?.includes('qq-mail:messages:send')),
    send: ['qq', 'linuxdo'].includes(source)
      && Boolean(scopes?.includes(`${prefix}:messages:send`)),
    sync: !localImap && Boolean(scopes?.includes(`${prefix}:sync`)),
  }
}

function sourceEnabled(config: AppConfig, source: IndexedMailSourceId): boolean {
  switch (source) {
    case 'gmail': return config.gmailEnabled && config.gmailWorkspaceEnabled
    case 'microsoft': return config.microsoftEnabled && config.microsoftWorkspaceEnabled
    case 'qq': return config.qqMailEnabled && config.qqMailWorkspaceEnabled
    case 'naver': return config.naverMailEnabled && config.naverMailWorkspaceEnabled
    case 'yandex': return config.yandexMailEnabled && config.yandexMailWorkspaceEnabled
    case 'linuxdo': return config.linuxDoMailWorkspaceEnabled
    case 'custom': return config.customMailEnabled && config.customMailWorkspaceEnabled
  }
}

function iCloudAccounts(accounts: ICloudAccount[]): MailSourceDescriptor {
  return {
    id: 'icloud',
    label: 'iCloud',
    accounts: accounts.map((account) => ({
      id: account.id,
      name: account.name,
      email: account.realEmail || account.icloudEmail || account.host,
      status: account.status === 'pending'
        ? 'syncing'
        : account.status === 'active' ? 'active' : 'error',
      needsAttention: account.status === 'error',
    })),
  }
}

type AccountResult = { accounts: Array<
  GmailAccount | MicrosoftAccount | QqMailAccount | NaverMailAccount | YandexMailAccount
> }

async function hasConnectedCustomMailAccount(
  request: AuthenticatedRequest,
  config: AppConfig,
): Promise<boolean> {
  try {
    const result = await request('/api/custom-mail/accounts') as {
      enabled?: boolean
      accounts?: Array<{ id: string }>
    }
    return Boolean(result.enabled && result.accounts?.length)
  } catch {
    // 旧授权没有该 scope 时服务端会拒绝请求：视作「没连接自定义邮箱」，
    // 反正也读不到，不必为此打扰用户。
    return false
  }
}

export async function discoverMailSources(
  request: AuthenticatedRequest,
  config: AppConfig,
  scopes: string[] | undefined,
): Promise<{
  sources: MailSourceDescriptor[]
  upgradeRequired: boolean
  unavailable: MailSourceId[]
}> {
  const omniSend = ['messages:send', 'drafts:read', 'drafts:write']
    .every((scope) => scopes?.includes(scope))
  const sources: MailSourceDescriptor[] = [{
    id: 'omnimail', label: 'OmniMail', accounts: [],
    capabilities: {
      attachments: Boolean(scopes?.includes('messages:attachments:read')),
      folders: false, reply: omniSend, send: omniSend, sync: false,
    },
  }]
  const unavailable: MailSourceId[] = []
  const tasks: Array<{
    id: MailSourceId
    load: () => Promise<MailSourceDescriptor | null>
  }> = []

  if (config.iCloudEnabled && config.iCloudWorkspaceEnabled) {
    tasks.push({
      id: 'icloud',
      load: async () => {
        const result = await request('/api/icloud/accounts') as { accounts: ICloudAccount[] }
        return result.accounts.length ? iCloudAccounts(result.accounts) : null
      },
    })
  }

  for (const id of INDEXED_SOURCE_IDS) {
    if (!sourceEnabled(config, id) || !hasSourceReadScopes(scopes, id)) continue
    const adapter = getIndexedSourceAdapter(id)!
    tasks.push({
      id,
      load: async () => {
        if (id === 'linuxdo') {
          const result = await request(adapter.accountsPath) as {
            enabled: boolean
            account: { id: string; username: string; status: string } | null
          }
          if (!result.enabled || !result.account) return null
          return {
            id,
            label: adapter.label,
            accounts: normalizeIndexedAccounts(id, [{
              id: result.account.id,
              name: result.account.username,
              username: result.account.username,
              status: result.account.status,
              identities: [{ name: result.account.username, email: result.account.username }],
            }]),
            capabilities: sourceCapabilities(scopes, id),
          }
        }
        if (id === 'custom') {
          const result = await request(adapter.accountsPath) as {
            enabled: boolean
            accounts: Array<{ id: string; name: string; email: string; status: string }>
          }
          if (!result.enabled || !result.accounts.length) return null
          return {
            id,
            label: adapter.label,
            accounts: normalizeIndexedAccounts(id, result.accounts),
            capabilities: sourceCapabilities(scopes, id),
          }
        }
        const result = await request(adapter.accountsPath) as AccountResult
        return result.accounts.length ? {
          id,
          label: adapter.label,
          accounts: normalizeIndexedAccounts(id, result.accounts),
          capabilities: sourceCapabilities(scopes, id),
        } : null
      },
    })
  }

  const settled = await Promise.allSettled(tasks.map(({ load }) => load()))
  settled.forEach((result, index) => {
    if (result.status === 'fulfilled') {
      if (result.value) sources.push(result.value)
    } else unavailable.push(tasks[index].id)
  })
  // custom 只有在「服务端已开启 + 用户确实连了自定义邮箱 + 当前授权缺 scope」时
  // 才提示重新授权，避免把没启用该功能的用户也拖进升级提示。
  const customNeedsUpgrade = sourceEnabled(config, 'custom')
    && !hasSourceScopes(scopes, 'custom')
    && (unavailable.includes('custom')
      || sources.some(({ id }) => id === 'custom')
      || await hasConnectedCustomMailAccount(request, config))
  const upgradeRequired = !omniSend || customNeedsUpgrade || INDEXED_SOURCE_IDS.some((id) => (
    id !== 'custom' && sourceEnabled(config, id) && !hasSourceScopes(scopes, id)
  ))
  return { sources, unavailable, upgradeRequired }
}

type MessageListResult = {
  messages: Array<
    GmailMessageSummary | MicrosoftMessageSummary | QqMailMessageSummary
    | NaverMailMessageSummary | YandexMailMessageSummary
  >
  page: { hasMore: boolean; nextCursor: string | null; limit: number }
}

function normalizeLinuxDoMessage(
  message: LinuxDoMailMessage,
  account: LinuxDoMailAccount,
): IndexedMessageSummary {
  return normalizeIndexedMessage({
    id: message.id,
    account: { id: account.id, name: account.username, email: account.username },
    senderName: message.from,
    senderAddress: message.from,
    recipients: [message.to],
    subject: message.subject,
    preview: message.preview,
    date: message.date,
    isRead: Boolean(message.isRead),
    hasAttachments: false,
  })
}

function normalizeLinuxDoDetail(
  message: LinuxDoMailMessage,
  account: LinuxDoMailAccount,
): IndexedMessageDetail {
  return {
    ...normalizeLinuxDoMessage(message, account),
    from: message.from,
    to: message.to,
    cc: '',
    body: message.body,
    html: message.html,
    attachmentCount: 0,
    attachments: [],
  }
}

function normalizeCustomMailMessage(
  message: CustomMailMessage,
  account: CustomMailAccount,
): IndexedMessageSummary {
  return normalizeIndexedMessage({
    id: message.id,
    account: { id: account.id, name: account.name, email: account.email },
    senderName: message.from,
    senderAddress: message.from,
    recipients: [message.to],
    subject: message.subject,
    preview: message.preview,
    date: message.date,
    isRead: Boolean(message.isRead),
    hasAttachments: false,
  })
}

function normalizeCustomMailDetail(
  message: CustomMailMessage,
  account: CustomMailAccount,
): IndexedMessageDetail {
  return {
    ...normalizeCustomMailMessage(message, account),
    from: message.from,
    to: message.to,
    cc: '',
    body: message.body,
    html: message.html,
    attachmentCount: 0,
    attachments: [],
  }
}

export async function listIndexedSourceMessages(
  request: AuthenticatedRequest,
  input: {
    source: IndexedMailSourceId
    accountId?: string
    query?: string
    cursor?: string
    folder?: string
  },
): Promise<{ messages: IndexedMessageSummary[]; page: MessageListResult['page'] }> {
  const adapter = getIndexedSourceAdapter(input.source)
  if (!adapter) throw new Error('不支持的邮箱来源。')
  if (input.source === 'custom') {
    const [accountResult, mailResult] = await Promise.all([
      request(adapter.accountsPath) as Promise<{ accounts: CustomMailAccount[] }>,
      input.accountId
        ? request(adapter.messagesPath(input)) as Promise<{ messages: CustomMailMessage[] }>
        : Promise.resolve({ messages: [] as CustomMailMessage[] }),
    ])
    const account = accountResult.accounts.find(({ id }) => id === input.accountId)
    return {
      messages: account
        ? mailResult.messages.map((message) => normalizeCustomMailMessage(message, account))
        : [],
      page: { hasMore: false, nextCursor: null, limit: 20 },
    }
  }
  if (input.source === 'linuxdo') {
    const [mailResult, accountResult] = await Promise.all([
      request(adapter.messagesPath(input)) as Promise<{ messages: LinuxDoMailMessage[] }>,
      request(adapter.accountsPath) as Promise<{ account: LinuxDoMailAccount | null }>,
    ])
    const account = accountResult.account
    return {
      messages: account
        ? mailResult.messages.map((message) => normalizeLinuxDoMessage(message, account))
        : [],
      page: { hasMore: false, nextCursor: null, limit: 20 },
    }
  }
  const result = await request(adapter.messagesPath(input)) as MessageListResult
  return { messages: result.messages.map(normalizeIndexedMessage), page: result.page }
}

export async function getIndexedSourceMessage(
  request: AuthenticatedRequest,
  input: {
    source: IndexedMailSourceId
    accountId: string
    id: string
    folder?: string
  },
): Promise<{ message: IndexedMessageDetail }> {
  const adapter = getIndexedSourceAdapter(input.source)
  if (!adapter) throw new Error('不支持的邮箱来源。')
  if (input.source === 'custom') {
    const [mailResult, accountResult] = await Promise.all([
      request(adapter.messagePath(input.accountId, input.id, input.folder)) as Promise<{
        message: CustomMailMessage
      }>,
      request(adapter.accountsPath) as Promise<{ accounts: CustomMailAccount[] }>,
    ])
    const account = accountResult.accounts.find(({ id }) => id === input.accountId)
    if (!account) throw new Error('自定义邮箱账号已经断开。')
    return { message: normalizeCustomMailDetail(mailResult.message, account) }
  }
  if (input.source === 'linuxdo') {
    const [mailResult, accountResult] = await Promise.all([
      request(adapter.messagePath(input.accountId, input.id, input.folder)) as Promise<{
        message: LinuxDoMailMessage
      }>,
      request(adapter.accountsPath) as Promise<{ account: LinuxDoMailAccount | null }>,
    ])
    if (!accountResult.account) throw new Error('Linux DO Mail 账号已经断开。')
    return { message: normalizeLinuxDoDetail(mailResult.message, accountResult.account) }
  }
  const result = await request(adapter.messagePath(input.accountId, input.id, input.folder)) as {
    message: GmailMessageDetail | MicrosoftMessageDetail | QqMailMessageDetail
      | NaverMailMessageDetail | YandexMailMessageDetail
  }
  return { message: normalizeIndexedMessageDetail(result.message) }
}

export async function listIndexedSourceFolders(
  request: AuthenticatedRequest,
  input: { source: IndexedMailSourceId; accountId: string },
): Promise<{ folders: MailSourceFolder[] }> {
  const adapter = getIndexedSourceAdapter(input.source)
  if (!adapter?.foldersPath) throw new Error('此邮箱来源不支持文件夹。')
  const result = await request(adapter.foldersPath(input.accountId)) as {
    folders: MicrosoftFolder[]
  }
  return {
    folders: result.folders.map((folder) => ({
      path: folder.path,
      label: folder.displayName || folder.path,
    })),
  }
}

export async function syncIndexedSource(
  request: AuthenticatedRequest,
  input: { source: IndexedMailSourceId; accountId: string },
): Promise<{ queued: true }> {
  const adapter = getIndexedSourceAdapter(input.source)
  if (!adapter?.syncPath) throw new Error('此邮箱来源不支持主动同步。')
  return request(adapter.syncPath(input.accountId), { method: 'POST' }) as Promise<{ queued: true }>
}

export function indexedSourceAttachmentPath(input: {
  source: IndexedMailSourceId
  accountId: string
  messageId: string
  attachmentId: string
}): string {
  const adapter = getIndexedSourceAdapter(input.source)
  if (!adapter || input.source === 'linuxdo') throw new Error('此邮箱来源没有可下载附件。')
  return adapter.attachmentPath(input.accountId, input.messageId, input.attachmentId)
}
