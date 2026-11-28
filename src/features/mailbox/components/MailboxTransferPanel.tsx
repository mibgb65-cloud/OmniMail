import { useEffect, useState, type FormEvent } from 'react'
import { api, type MailboxAddress, type MailboxTransfer } from '../../../shared/api'
import { errorMessage } from '../../../shared/api/errorMessage'
import { t } from '../../../shared/i18n'

const statuses = {
  pending: '待确认',
  accepted: '已接收',
  declined: '已拒绝',
  cancelled: '已撤回',
  expired: '已过期',
} as const

export function MailboxTransferPanel({ mailboxes, onChanged }: {
  mailboxes: MailboxAddress[]
  onChanged: () => Promise<void>
}) {
  const [snapshot, setSnapshot] = useState<{ userId: string; transfers: MailboxTransfer[] } | null>(null)
  const [address, setAddress] = useState('')
  const [recipientId, setRecipientId] = useState('')
  const [includeHistory, setIncludeHistory] = useState(false)
  const [busy, setBusy] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [confirm, setConfirm] = useState<MailboxTransfer | null>(null)
  const transferable = mailboxes.filter((mailbox) => mailbox.isActive && !mailbox.isPrimary
    && !mailbox.expiresAt && !mailbox.archiveOf)

  async function refresh(signal?: AbortSignal) {
    setLoading(true); setError('')
    try {
      const response = await api.mailboxTransfers(signal)
      if (!signal?.aborted) setSnapshot(response)
    } catch (cause) {
      if (!signal?.aborted) setError(errorMessage(cause))
    } finally {
      if (!signal?.aborted) setLoading(false)
    }
  }

  useEffect(() => {
    const controller = new AbortController()
    void refresh(controller.signal)
    return () => controller.abort()
  }, [])

  async function send(event: FormEvent) {
    event.preventDefault()
    if (!address || !recipientId.trim() || busy) return
    setBusy(true); setError('')
    try {
      await api.createMailboxTransfer(address, recipientId.trim(), includeHistory)
      setAddress(''); setRecipientId(''); setIncludeHistory(false)
      await refresh()
    } catch (cause) {
      setError(errorMessage(cause))
    } finally { setBusy(false) }
  }

  async function resolve(item: MailboxTransfer, action: 'accept' | 'decline' | 'cancel') {
    if (busy) return
    setBusy(true); setError('')
    try {
      await api.resolveMailboxTransfer(item.id, action)
      setConfirm(null)
      await onChanged()
      await refresh()
    } catch (cause) {
      setError(errorMessage(cause))
    } finally { setBusy(false) }
  }

  return <section className="mailbox-lifecycle-section" aria-label={t('邮箱转移')}>
    <div className="mailbox-lifecycle-row">
      <strong>{t('我的接收编号')}</strong>
      {snapshot && <label className="mailbox-transfer-code">
        <span className="sr-only">{t('我的接收编号')}</span>
        <input readOnly value={snapshot.userId} onFocus={(event) => event.currentTarget.select()} />
      </label>}
      <button type="button" className="button button--secondary button--small" disabled={loading || busy} onClick={() => void refresh()}>{t('刷新转移请求')}</button>
    </div>
    {transferable.length > 0 && <form className="mailbox-transfer-form" onSubmit={(event) => void send(event)}>
      <label>{t('选择要转移的邮箱')}
        <select value={address} onChange={(event) => setAddress(event.target.value)} required>
          <option value="">{t('选择邮箱地址')}</option>
          {transferable.map((mailbox) => <option key={mailbox.address} value={mailbox.address}>{mailbox.address}</option>)}
        </select>
      </label>
      <label>{t('接收方编号')}
        <input value={recipientId} maxLength={36} onChange={(event) => setRecipientId(event.target.value)} required />
      </label>
      <label className="mailbox-check"><input type="checkbox" checked={includeHistory} onChange={(event) => setIncludeHistory(event.target.checked)} />
        {t('一起转移历史邮件和附件')}</label>
      <p className="mailbox-category-note">{t(includeHistory
        ? '接收方确认后将可查看全部历史邮件；原有草稿不会转移。'
        : '只转地址：历史邮件和附件保留在原账号的私有地址归档，草稿保留在原主邮箱。')}</p>
      <button type="submit" className="button button--primary button--small" disabled={busy || !address || !recipientId.trim()}>
        {t('发起转移请求')}
      </button>
    </form>}
    {error && <p role="alert">{error}</p>}
    {loading ? <p role="status">{t('正在读取转移请求…')}</p>
      : snapshot?.transfers.length === 0 && <p>{t('暂无邮箱转移请求。')}</p>}
    {snapshot?.transfers.map((item) => <div key={item.id} className="mailbox-lifecycle-section">
      <strong>{item.address}</strong>
      <p className="mailbox-category-note">{t(item.direction === 'incoming' ? '收到的转移' : '发出的转移')}
        {' · '}{t(item.includeHistory ? '包含历史邮件' : '仅转移地址')}{' · '}{t(statuses[item.status])}</p>
      {item.status === 'pending' && <div className="mailbox-lifecycle-row">
        {item.direction === 'incoming' ? <>
          <button type="button" className="button button--secondary button--small" disabled={busy} onClick={() => setConfirm(item)}>{t('接收邮箱')}</button>
          <button type="button" className="button button--secondary button--small" disabled={busy} onClick={() => void resolve(item, 'decline')}>{t('拒绝转移')}</button>
        </> : <button type="button" className="button button--secondary button--small" disabled={busy} onClick={() => void resolve(item, 'cancel')}>{t('撤回转移')}</button>}
      </div>}
      {confirm?.id === item.id && <div className="mailbox-lifecycle-row">
        <p>{t('确认接收此邮箱？它会占用你的邮箱配额。')}</p>
        <button type="button" className="button button--primary button--small" disabled={busy} onClick={() => void resolve(item, 'accept')}>{t('确认接收')}</button>
        <button type="button" className="button button--secondary button--small" disabled={busy} onClick={() => setConfirm(null)}>{t('取消')}</button>
      </div>}
    </div>)}
  </section>
}
