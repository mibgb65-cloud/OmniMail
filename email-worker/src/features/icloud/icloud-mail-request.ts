import { ICloudRemoteError } from './icloud-apple'
import { ICloudStoreError } from './icloud-store'
import type { ICloudAccount } from './icloud-types'

export async function imapClient(email: string, appPassword: string) {
  const { ICloudImapClient } = await import('./icloud-imap')
  return new ICloudImapClient(email, appPassword)
}

export function mailFolder(params: URLSearchParams): 'inbox' | 'junk' {
  const folders = params.getAll('folder')
  if (!folders.length || (folders.length === 1 && folders[0] === 'inbox')) return 'inbox'
  if (folders.length === 1 && folders[0] === 'junk') return 'junk'
  throw new ICloudStoreError(400, 'iCloud 邮件文件夹参数无效。')
}

export function mailAccountId(params: URLSearchParams): string {
  const accountId = params.get('accountId')
  if (!accountId) throw new ICloudStoreError(400, '缺少 accountId。')
  if (!/^[a-z0-9_-]{1,128}$/i.test(accountId)) {
    throw new ICloudStoreError(400, 'iCloud 账号参数无效。')
  }
  return accountId
}

export async function withJunkImap<T>(
  account: ICloudAccount,
  read: (client: Awaited<ReturnType<typeof imapClient>>) => Promise<T>,
): Promise<T> {
  if (!account.icloudEmail || !account.appPassword) {
    throw new ICloudStoreError(400, '查看垃圾邮件需要先配置应用专用密码。')
  }
  let client: Awaited<ReturnType<typeof imapClient>> | undefined
  try {
    client = await imapClient(account.icloudEmail, account.appPassword)
    await client.open()
    return await read(client)
  } catch (error) {
    // Apple 拒绝凭据不等于 OmniMail 登录过期，避免触发前端退出登录。
    if (error instanceof ICloudRemoteError && error.status === 401) {
      throw new ICloudStoreError(400, 'iCloud 拒绝了 IMAP 登录，请检查应用专用密码。')
    }
    if (error instanceof ICloudRemoteError) throw error
    throw new ICloudRemoteError(502, '暂时无法读取 iCloud 垃圾邮件，请稍后重试。')
  } finally {
    await client?.close()
  }
}
