import { useEffect, useRef, useState } from 'react'
import { api, type ICloudMessage } from '../../../shared/api'
import { errorMessage } from '../../../shared/api/errorMessage'
import {
  activateICloudMailCacheUser,
  iCloudInboxKey,
  readICloudInboxCache,
  readICloudInboxMessageCache,
  writeICloudInboxCache,
  writeICloudInboxMessageCache,
  type ICloudInboxScope,
  type ICloudInboxSnapshot,
  type ICloudMessageLocation,
} from './icloudMailCache'

type ListView = {
  key: string
  snapshot: ICloudInboxSnapshot | null
  loading: boolean
  error: string
}

type OpenMessage = { key: string; message: ICloudMessage; loading: boolean; error: string }

export function useICloudFolderMail({ userId, accountId, folder, alias, query }: ICloudInboxScope) {
  const key = iCloudInboxKey({ userId, accountId, folder, alias, query })
  const [list, setList] = useState<ListView | null>(null)
  const [detail, setDetail] = useState<OpenMessage | null>(null)
  const [revision, setRevision] = useState(0)
  const appliedRevision = useRef(0)
  const detailController = useRef<AbortController | null>(null)
  const current = accountId && list?.key === key ? list : null
  const snapshot = current?.snapshot
  const detailKey = JSON.stringify([key, snapshot?.method, snapshot?.uidValidity])
  const opened = snapshot && detail?.key === detailKey ? detail : null

  useEffect(() => activateICloudMailCacheUser(userId), [userId])

  useEffect(() => {
    if (!accountId) return
    const scope = { userId, accountId, folder, alias, query }
    const cached = readICloudInboxCache(scope)
    const force = revision !== appliedRevision.current
    appliedRevision.current = revision
    if (cached?.fresh && !force) {
      setList({ key, snapshot: cached.value, loading: false, error: '' })
      return
    }
    const controller = new AbortController()
    const previous = folder === 'inbox' ? cached?.value ?? null : null
    setList({ key, snapshot: previous, loading: true, error: '' })
    void (async () => {
      try {
        const result = await api.iCloudInbox(accountId, folder, alias, query, controller.signal)
        if (controller.signal.aborted) return
        if (folder === 'junk' && (result.method !== 'imap' || !Number.isInteger(result.uidValidity)
          || (result.uidValidity ?? 0) < 1 || (result.uidValidity ?? 0) > 0xffff_ffff)) {
          throw new Error('iCloud 未返回有效的垃圾邮件文件夹版本。')
        }
        const snapshot = writeICloudInboxCache(scope, result)
        setList({ key, snapshot, loading: false, error: '' })
      } catch (error) {
        if (!controller.signal.aborted) setList({ key, snapshot: previous, loading: false, error: errorMessage(error) })
      }
    })()
    return () => controller.abort()
  }, [accountId, alias, folder, key, query, revision, userId])

  useEffect(() => {
    setDetail(null)
    return () => detailController.current?.abort()
  }, [detailKey])

  function closeMessage() {
    detailController.current?.abort()
    setDetail(null)
  }

  function markInboxRead(id: string) {
    setList((list) => list?.key === key && list.snapshot ? {
      ...list,
      snapshot: { ...list.snapshot, messages: list.snapshot.messages.map((item) => (
        item.id === id ? { ...item, isRead: true } : item
      )) },
    } : list)
  }

  async function openMessage(message: ICloudMessage) {
    detailController.current?.abort()
    if (!snapshot) return
    if (snapshot.method !== 'imap' || !/^\d+$/.test(message.id)) {
      setDetail({ key: detailKey, message, loading: false, error: '' })
      return
    }
    const location: ICloudMessageLocation = folder === 'junk' && snapshot.uidValidity
      ? { folder, uidValidity: snapshot.uidValidity } : { folder: 'inbox' }
    if (location.folder !== folder) return
    // Junk 每次打开都让服务端重新确认 UIDVALIDITY，不显示可能已过期的正文。
    const cached = location.folder === 'inbox' ? readICloudInboxMessageCache(userId, accountId, message.id) : null
    setDetail({ key: detailKey, message: cached?.value ?? message, loading: !cached, error: '' })
    if (cached?.value.isRead) markInboxRead(message.id)
    if (cached?.fresh) return

    const controller = new AbortController()
    detailController.current = controller
    try {
      const { message: result } = await api.iCloudMessage(accountId, message.id, location, controller.signal)
      if (controller.signal.aborted) return
      if (location.folder === 'inbox') {
        writeICloudInboxMessageCache(userId, accountId, result)
        if (result.isRead) markInboxRead(result.id)
      }
      setDetail({ key: detailKey, message: result, loading: false, error: '' })
    } catch (error) {
      if (!controller.signal.aborted) {
        setDetail({ key: detailKey, message: cached?.value ?? message, loading: false, error: errorMessage(error) })
      }
    }
  }

  return {
    messages: snapshot?.messages,
    method: snapshot?.method ?? '',
    syncing: Boolean(accountId) && (current?.loading ?? true),
    listError: current?.error ?? '',
    opened: opened?.message ?? null,
    messageLoading: opened?.loading ?? false,
    messageError: opened?.error ?? '',
    refresh: () => setRevision((value) => value + 1),
    openMessage,
    closeMessage,
  } as const
}
