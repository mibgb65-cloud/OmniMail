import { ArrowDownLeft, ArrowUpRight, Check, Copy, Fingerprint, Inbox, LoaderCircle, Plus, RefreshCw } from 'lucide-react'
import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { api, type MailboxAddress, type MailboxTransfer } from '../../../shared/api'
import { errorMessage } from '../../../shared/api/errorMessage'
import { t } from '../../../shared/i18n'
import '../styles/mailbox-transfer.css'

const statuses = {
  pending: '待确认',
  accepted: '已接收',
  declined: '已拒绝',
  cancelled: '已撤回',
  expired: '已过期',
} as const

export function MailboxTransferPanel({ mailboxes, canManage, onChanged }: {
  mailboxes: MailboxAddress[]
  canManage: boolean
  onChanged: () => Promise<void>
}) {
  const transferFormId = useId()
  const receiverCode = useRef<HTMLElement>(null)
  const [showForm, setShowForm] = useState(false)
  const [snapshot, setSnapshot] = useState<{ userId: string; transfers: MailboxTransfer[] } | null>(null)
  const [address, setAddress] = useState('')
  const [recipientId, setRecipientId] = useState('')
  const [includeHistory, setIncludeHistory] = useState(false)
  const [busy, setBusy] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [copyStatus, setCopyStatus] = useState<'idle' | 'copied' | 'failed'>('idle')
  const [confirm, setConfirm] = useState<MailboxTransfer | null>(null)
  const transferable = canManage ? mailboxes.filter((mailbox) => mailbox.isActive && !mailbox.isPrimary
    && !mailbox.expiresAt && !mailbox.archiveOf) : []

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
    if (!transferable.some((mailbox) => mailbox.address === address) || !recipientId.trim() || busy) return
    setBusy(true); setError(''); setNotice('')
    try {
      await api.createMailboxTransfer(address, recipientId.trim(), includeHistory)
      setAddress(''); setRecipientId(''); setIncludeHistory(false)
      setShowForm(false)
      setNotice(t('转移请求已发出，等待对方确认。'))
      await refresh()
    } catch (cause) {
      setError(errorMessage(cause))
    } finally { setBusy(false) }
  }

  async function resolve(item: MailboxTransfer, action: 'accept' | 'decline' | 'cancel') {
    if (busy) return
    setBusy(true); setError(''); setNotice('')
    try {
      await api.resolveMailboxTransfer(item.id, action)
      setConfirm(null)
      setNotice(t(action === 'accept' ? '邮箱已接收。' : action === 'decline' ? '已拒绝此请求。' : '已撤回此请求。'))
      await onChanged()
      await refresh()
    } catch (cause) {
      setError(errorMessage(cause))
    } finally { setBusy(false) }
  }

  async function copyReceiverId() {
    if (!snapshot?.userId) return
    try {
      await navigator.clipboard.writeText(snapshot.userId)
      setCopyStatus('copied')
    } catch {
      const selection = window.getSelection()
      if (selection && receiverCode.current) {
        const range = document.createRange()
        range.selectNodeContents(receiverCode.current)
        selection.removeAllRanges()
        selection.addRange(range)
      }
      setCopyStatus('failed')
    }
  }

  return <div className="mailbox-transfer-panel">
    <section className="mailbox-transfer-identity" aria-label={t('我的接收编号')}>
      <div className="mailbox-transfer-identity__intro">
        <span className="mailbox-transfer-icon"><Fingerprint size={17} aria-hidden="true" /></span>
        <div>
          <h3>{t('我的接收编号')}</h3>
          <p>{t('将编号发给对方，对方就能向你发起邮箱转移。')}</p>
        </div>
        <button type="button" className="button button--secondary button--small" disabled={!snapshot?.userId}
          aria-label={t('复制接收编号')} onClick={() => void copyReceiverId()}>
          {copyStatus === 'copied' ? <Check size={15} aria-hidden="true" /> : <Copy size={15} aria-hidden="true" />}
          {t(copyStatus === 'copied' ? '已复制' : '复制')}
        </button>
      </div>
      {snapshot?.userId && <code className="mailbox-transfer-code" ref={receiverCode}>{snapshot.userId}</code>}
      {loading && !snapshot && <p role="status">{t('正在读取转移请求…')}</p>}
      {copyStatus !== 'idle' && <p className="mailbox-transfer-feedback" role="status">
        {t(copyStatus === 'copied' ? '接收编号已复制' : '无法自动复制，请选中编号后手动复制。')}
      </p>}
    </section>

    {error && <p className="mailbox-transfer-feedback is-error" role="alert">{error}</p>}
    {notice && <p className="mailbox-transfer-feedback" role="status">{notice}</p>}
    <div className="mailbox-transfer-actions">
      {transferable.length > 0
        ? <button type="button" className="button button--primary button--small" aria-expanded={showForm}
          aria-controls={showForm ? transferFormId : undefined} disabled={busy}
          onClick={() => setShowForm(!showForm)}>
          {showForm ? t('收起表单') : <><Plus size={15} aria-hidden="true" />{t('新建转移请求')}</>}
        </button>
        : canManage && <p>{t('当前没有可转移的邮箱。主邮箱和已设置有效期的地址不能转移。')}</p>}
    </div>
    {showForm && transferable.length > 0 && <form id={transferFormId} className="mailbox-transfer-form" onSubmit={(event) => void send(event)}>
      <label>{t('选择要转移的邮箱')}
        <select value={address} onChange={(event) => setAddress(event.target.value)} required>
          <option value="">{t('选择邮箱地址')}</option>
          {transferable.map((mailbox) => <option key={mailbox.address} value={mailbox.address}>{mailbox.address}</option>)}
        </select>
      </label>
      <label>{t('接收方编号')}
        <input value={recipientId} maxLength={36} onChange={(event) => setRecipientId(event.target.value)}
          placeholder={t('粘贴对方的接收编号')} autoComplete="off" spellCheck={false} required />
      </label>
      <fieldset className="mailbox-transfer-modes">
        <legend>{t('转移方式')}</legend>
        <label><input type="radio" name={transferFormId} checked={!includeHistory} onChange={() => setIncludeHistory(false)} />{t('仅转移地址')}</label>
        <label><input type="radio" name={transferFormId} checked={includeHistory} onChange={() => setIncludeHistory(true)} />{t('包含历史邮件')}</label>
      </fieldset>
      <p>{t(includeHistory
        ? '接收方确认后将可查看全部历史邮件；原有草稿不会转移。'
        : '只转地址：历史邮件和附件保留在原账号的私有地址归档，草稿保留在原主邮箱。')}</p>
      <button type="submit" className="button button--primary button--small" disabled={busy || !address || !recipientId.trim()}>
        {t('发起转移请求')}
      </button>
    </form>}
    <section className="mailbox-transfer-requests" aria-label={t('转移请求')} aria-busy={loading}>
      <header>
        <h3>{t('转移请求')}</h3>
        <button type="button" className="icon-button" aria-label={t('刷新转移请求')} disabled={loading || busy}
          onClick={() => void refresh()}>
          {loading ? <LoaderCircle className="spin" size={15} aria-hidden="true" /> : <RefreshCw size={15} aria-hidden="true" />}
        </button>
      </header>
      {snapshot?.transfers.length === 0 && <div className="mailbox-transfer-empty">
        <span className="mailbox-transfer-icon"><Inbox size={17} aria-hidden="true" /></span>
        <strong>{t('暂无邮箱转移请求。')}</strong>
        <p>{t('收到或发起的请求会在这里显示。')}</p>
      </div>}
      {snapshot?.transfers.map((item) => <article key={item.id} className="mailbox-transfer-request">
      <div className="mailbox-transfer-request__head">
        <span className="mailbox-transfer-icon">{item.direction === 'incoming'
          ? <ArrowDownLeft size={16} aria-hidden="true" /> : <ArrowUpRight size={16} aria-hidden="true" />}</span>
        <div>
          <strong>{item.address}</strong>
          <p>{t(item.direction === 'incoming' ? '收到的转移' : '发出的转移')}{' · '}
            {t(item.includeHistory ? '包含历史邮件' : '仅转移地址')}</p>
        </div>
        <span className={`mailbox-transfer-state is-${item.status}`}>{t(statuses[item.status])}</span>
      </div>
      {item.status === 'pending' && <div className="mailbox-lifecycle-row">
        {item.direction === 'incoming' ? <>
          <button type="button" className="button button--secondary button--small" disabled={busy} onClick={() => setConfirm(item)}>{t('接收邮箱')}</button>
          <button type="button" className="button button--secondary button--small" disabled={busy} onClick={() => void resolve(item, 'decline')}>{t('拒绝转移')}</button>
        </> : <button type="button" className="button button--secondary button--small" disabled={busy} onClick={() => void resolve(item, 'cancel')}>{t('撤回转移')}</button>}
      </div>}
      {item.status === 'pending' && confirm?.id === item.id && <div className="mailbox-transfer-confirm">
        <p>{t('确认接收此邮箱？它会占用你的邮箱配额。')}</p>
        <div className="mailbox-lifecycle-row">
          <button type="button" className="button button--primary button--small" disabled={busy} onClick={() => void resolve(item, 'accept')}>{t('确认接收')}</button>
          <button type="button" className="button button--secondary button--small" disabled={busy} onClick={() => setConfirm(null)}>{t('取消')}</button>
        </div>
      </div>}
      </article>)}
    </section>
  </div>
}
