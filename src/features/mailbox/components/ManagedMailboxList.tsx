import { ChevronDown, ChevronUp, GripVertical, LoaderCircle, Star, Trash2 } from 'lucide-react'
import { useRef, useState } from 'react'
import {
  api,
  type MailboxAddress,
  type MailboxCategory,
  type MailboxScope,
} from '../../../shared/api'
import { t } from '../../../shared/i18n'
import { mailboxCategory, mailboxCategoryLabels, type MailboxCategoryFilter } from '../model/mailboxCategories'
import { MailboxCategorySelect } from './MailboxCategoryControls'
import { MailboxExpiryControls } from './MailboxExpiryControls'
import { DangerConfirmDialog } from '../../../shared/ui/dialogs/DangerConfirmDialog'

type BusyAction = 'toggle' | 'primary' | 'delete' | 'category' | 'expiry' | 'organization' | ''

function errorMessage(error: unknown): string {
  return t(error instanceof Error ? error.message : '操作失败，请重试。')
}

export function ManagedMailboxList({
  mailboxes,
  scope,
  orderCategory,
  disabled,
  onMailboxesChanged,
  onScopeChange,
  onOpenArchive,
  onError,
  onNotice,
}: {
  mailboxes: MailboxAddress[]
  scope: MailboxScope
  orderCategory: MailboxCategoryFilter
  disabled: boolean
  onMailboxesChanged: () => Promise<void>
  onScopeChange: (scope: MailboxScope) => void
  onOpenArchive: (address: string) => void
  onError: (message: string) => void
  onNotice: (message: string) => void
}) {
  const [busyAddress, setBusyAddress] = useState('')
  const [busyAction, setBusyAction] = useState<BusyAction>('')
  const [pendingDelete, setPendingDelete] = useState<MailboxAddress | null>(null)
  const [organizing, setOrganizing] = useState(false)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [bulkCategory, setBulkCategory] = useState<MailboxCategory>('daily')
  const dragged = useRef('')
  const mutable = mailboxes.filter((mailbox) => !mailbox.isPrimary && !mailbox.archiveOf)
  const selectedAddresses = mutable.map(({ address }) => address).filter((address) => selected.has(address))
  const orderable = orderCategory !== 'all' && mutable.length > 1 && mutable.length <= 500

  function begin(address: string, action: BusyAction) {
    setBusyAddress(address)
    setBusyAction(action)
    onError('')
    onNotice('')
  }

  function finish() {
    setBusyAddress('')
    setBusyAction('')
  }

  async function toggle(mailbox: MailboxAddress) {
    begin(mailbox.address, 'toggle')
    try {
      await api.updateMailbox(mailbox.address, !mailbox.isActive)
      await onMailboxesChanged()
      if (mailbox.isActive && scope.type === 'mailbox' && scope.value === mailbox.address) {
        onScopeChange({ type: 'all' })
      }
      onNotice(t(mailbox.isActive ? '邮箱地址已停用' : '邮箱地址已启用'))
    } catch (error) {
      onError(errorMessage(error))
    } finally {
      finish()
    }
  }

  async function setPrimary(mailbox: MailboxAddress) {
    begin(mailbox.address, 'primary')
    try {
      await api.setPrimaryMailbox(mailbox.address)
      await onMailboxesChanged()
      onNotice(t('邮箱已设为主邮箱'))
    } catch (error) {
      onError(errorMessage(error))
    } finally {
      finish()
    }
  }

  async function changeCategory(mailbox: MailboxAddress, category: MailboxCategory) {
    if (blocked || mailbox.isPrimary || mailboxCategory(mailbox) === category) return
    begin(mailbox.address, 'category')
    try {
      await api.setMailboxCategory(mailbox.address, category)
      await onMailboxesChanged()
      onNotice(t('邮箱分类已更新'))
    } catch (error) {
      onError(errorMessage(error))
    } finally {
      finish()
    }
  }

  async function changeExpiry(mailbox: MailboxAddress, days: number | null) {
    if (blocked) return
    begin(mailbox.address, 'expiry')
    try {
      await api.setMailboxExpiry(mailbox.address, days)
      await onMailboxesChanged()
      onNotice(t(days === null ? '已取消自动删除' : '邮箱有效期已更新'))
    } catch (error) { onError(errorMessage(error)) } finally { finish() }
  }

  async function organize(action: 'categorize' | 'reorder', category: MailboxCategory, addresses: string[]) {
    if (blocked || !addresses.length) return
    begin(addresses[0], 'organization')
    try {
      await api.organizeMailboxes(action, category, addresses)
      await onMailboxesChanged()
      if (action === 'categorize') setSelected(new Set())
      onNotice(t(action === 'reorder' ? '邮箱顺序已保存' : '邮箱分类已更新'))
    } catch (error) { onError(errorMessage(error)) } finally { finish() }
  }

  function move(source: string, target: string) {
    if (!orderable || source === target) return
    const addresses = mutable.map(({ address }) => address)
    const from = addresses.indexOf(source)
    const to = addresses.indexOf(target)
    if (from < 0 || to < 0) return
    addresses.splice(from, 1)
    addresses.splice(to, 0, source)
    void organize('reorder', orderCategory, addresses)
  }

  async function confirmDelete() {
    const mailbox = pendingDelete
    if (!mailbox || busyAddress || disabled) return
    begin(mailbox.address, 'delete')
    try {
      await api.deleteMailbox(mailbox.address)
      await onMailboxesChanged()
      if (scope.type === 'mailbox' && scope.value === mailbox.address) {
        onScopeChange({ type: 'all' })
      }
      setPendingDelete(null)
      onNotice(t('邮箱删除任务已开始'))
    } catch (error) {
      setPendingDelete(null)
      onError(errorMessage(error))
    } finally {
      finish()
    }
  }

  const blocked = disabled || Boolean(busyAddress)
  return (
    <>
      {mutable.length > 0 && <div className="mailbox-lifecycle-section">
        <button type="button" className="button button--secondary button--small" aria-expanded={organizing}
          onClick={() => { setOrganizing(!organizing); setSelected(new Set()) }}>{t('批量整理与排序')}</button>
        {organizing && <>
          <div className="mailbox-lifecycle-row">
            <button type="button" className="button button--secondary button--small" disabled={blocked}
              onClick={() => setSelected(new Set(mutable.slice(0, 100).map(({ address }) => address)))}>{t('选择当前结果（最多 100 项）')}</button>
            <MailboxCategorySelect label={t('批量移动到分类')} value={bulkCategory} onChange={setBulkCategory} disabled={blocked} />
            <button type="button" className="button button--primary button--small"
              disabled={blocked || !selectedAddresses.length || selectedAddresses.length > 100}
              onClick={() => void organize('categorize', bulkCategory, selectedAddresses)}>
              {t('移动所选：{count}', { count: selectedAddresses.length })}
            </button>
          </div>
          <p className="mailbox-category-note">{t(orderable
            ? '可拖动排序，也可用上移和下移按钮。'
            : '排序前请选择一个分类并清空地址搜索。')}</p>
        </>}
      </div>}
      <div className="managed-mailboxes">
        {mailboxes.map((mailbox) => {
          const position = mutable.findIndex((item) => item.address === mailbox.address)
          const draggable = organizing && orderable && position >= 0 && !blocked
          return <div className="managed-mailbox" key={mailbox.address}
            onDragOver={(event) => { if (draggable && dragged.current) event.preventDefault() }}
            onDrop={(event) => {
              if (!draggable || !dragged.current) return
              event.preventDefault(); move(dragged.current, mailbox.address); dragged.current = ''
            }}>
            <span className={mailbox.isActive ? 'is-active' : ''} aria-hidden="true" />
            <div className="managed-mailbox__details">
              <strong>{mailbox.archiveOf || mailbox.address}</strong>
              <small>{t(mailbox.archiveOf ? '地址归档 · 不收发邮件'
                : mailbox.domainActive === false ? '域名不可用 · 历史可读'
                  : mailbox.isPrimary ? '主邮箱 · 始终启用'
                  : mailbox.isActive ? '正在接收邮件' : '已停止接收新邮件')}</small>
              {!mailbox.archiveOf && <small>{t(mailboxCategoryLabels[mailboxCategory(mailbox)])}</small>}
            </div>
            <div className="managed-mailbox__actions">
              {organizing && position >= 0 && <>
                {orderable && <span aria-hidden="true" className="mailbox-drag-handle" draggable={draggable}
                  onDragStart={(event) => {
                    dragged.current = mailbox.address
                    event.dataTransfer.setData('text/plain', mailbox.address)
                    event.dataTransfer.effectAllowed = 'move'
                  }} onDragEnd={() => { dragged.current = '' }}><GripVertical size={15} /></span>}
                <input type="checkbox" checked={selected.has(mailbox.address)} disabled={blocked}
                  aria-label={t('选择邮箱：{address}', { address: mailbox.address })}
                  onChange={(event) => {
                    const checked = event.target.checked
                    setSelected((current) => {
                      const next = new Set(current)
                      if (checked) next.add(mailbox.address); else next.delete(mailbox.address)
                      return next
                    })
                  }} />
                {orderable && <><button className="icon-button" type="button" disabled={blocked || position === 0}
                  aria-label={t('上移邮箱：{address}', { address: mailbox.address })}
                  onClick={() => move(mailbox.address, mutable[position - 1].address)}><ChevronUp size={14} /></button>
                <button className="icon-button" type="button" disabled={blocked || position === mutable.length - 1}
                  aria-label={t('下移邮箱：{address}', { address: mailbox.address })}
                  onClick={() => move(mailbox.address, mutable[position + 1].address)}><ChevronDown size={14} /></button></>}
              </>}
              {mailbox.isPrimary ? (
                <span className="managed-mailbox__primary">
                  <Star size={13} />{t('当前主邮箱')}
                </span>
              ) : mailbox.archiveOf ? <>
                <button type="button" className="button button--secondary button--small"
                  disabled={blocked} onClick={() => onOpenArchive(mailbox.address)}>{t('打开地址归档')}</button>
                <button type="button" className="icon-button icon-button--small icon-button--danger" disabled={blocked}
                  aria-label={t('删除地址归档：{address}', { address: mailbox.archiveOf })}
                  onClick={() => setPendingDelete(mailbox)}><Trash2 size={14} /></button>
              </> : <>
                <MailboxCategorySelect label={t('修改邮箱分类：{address}', { address: mailbox.address })}
                  value={mailboxCategory(mailbox)} disabled={blocked}
                  onChange={(category) => void changeCategory(mailbox, category)} />
                {mailbox.isActive && mailboxCategory(mailbox) === 'daily' && <button
                  className="button button--secondary button--small"
                  type="button" disabled={blocked}
                  onClick={() => void setPrimary(mailbox)}
                >
                  {busyAddress === mailbox.address && busyAction === 'primary'
                    ? <LoaderCircle className="spin" size={14} />
                    : <Star size={14} />}
                  {t('设为主邮箱')}
                </button>}
                <button className="button button--secondary button--small"
                  type="button" disabled={blocked} onClick={() => void toggle(mailbox)}>
                  {busyAddress === mailbox.address && busyAction === 'toggle'
                    && <LoaderCircle className="spin" size={14} />}
                  {t(mailbox.isActive ? '停用' : '启用')}
                </button>
                <button className="icon-button icon-button--small icon-button--danger"
                  type="button" disabled={blocked}
                  aria-label={t('删除邮箱：{address}', { address: mailbox.address })}
                  data-tooltip={t('删除邮箱')} onClick={() => setPendingDelete(mailbox)}>
                  <Trash2 size={14} />
                </button>
              </>}
            </div>
            {!mailbox.archiveOf && mailboxCategory(mailbox) === 'temporary' && <MailboxExpiryControls
              address={mailbox.address} expiresAt={mailbox.expiresAt} disabled={blocked}
              onChange={(days) => void changeExpiry(mailbox, days)} />}
          </div>
        })}
      </div>
      {pendingDelete && <DangerConfirmDialog
        icon={Trash2}
        eyebrow={t('邮箱地址管理')}
        title={t(pendingDelete.archiveOf ? '删除地址归档？' : '删除邮箱地址？')}
        description={pendingDelete.archiveOf
          ? t('仅删除当前账户中“{address}”的归档，不影响已转移的地址。', { address: pendingDelete.archiveOf })
          : t('邮箱地址“{address}”将从当前账户中移除。', { address: pendingDelete.address })}
        impactTitle={t('主存储数据无法恢复')}
        impactDescription={t(pendingDelete.archiveOf
          ? '归档中的邮件和附件将从主存储永久删除；备份仍按保留策略保存。'
          : '该地址的历史邮件、草稿和附件将从主存储永久删除；备份仍按保留策略保存，地址也会被释放。')}
        confirmLabel={t(busyAddress === pendingDelete.address && busyAction === 'delete'
          ? '正在删除…' : '删除邮箱')}
        onCancel={() => { if (!busyAddress) setPendingDelete(null) }}
        onConfirm={() => void confirmDelete()}
      />}
    </>
  )
}
