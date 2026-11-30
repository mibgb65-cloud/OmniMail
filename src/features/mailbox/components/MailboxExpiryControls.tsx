import { useState } from 'react'
import { t } from '../../../shared/i18n'

export function MailboxExpiryControls({ address, expiresAt, disabled, onChange }: {
  address: string
  expiresAt?: number | null
  disabled: boolean
  onChange: (days: number | null) => void
}) {
  const [daysText, setDaysText] = useState('3')
  const days = Number(daysText)
  const valid = Number.isInteger(days) && days >= 1 && days <= 30
  return <div className="mailbox-expiry-controls">
    <p className="mailbox-category-note">{expiresAt
      ? t('到期：{date}', { date: new Date(expiresAt * 1000).toLocaleString() })
      : t('未设置自动删除')}</p>
    <div className="mailbox-lifecycle-row">
      <input type="number" min={1} max={30} value={daysText}
        aria-label={t('邮箱有效期（天）：{address}', { address })}
        onChange={(event) => setDaysText(event.target.value)} disabled={disabled} />
      <button type="button" className="button button--secondary button--small"
        disabled={!valid || disabled} onClick={() => onChange(days)}>{t(expiresAt ? '更新有效期' : '设置有效期')}</button>
      {expiresAt && <button type="button" className="button button--secondary button--small"
        disabled={disabled} onClick={() => onChange(null)}>{t('取消到期')}</button>}
    </div>
    <p className="mailbox-category-note">{t('到期后停止收发，并永久清理邮件、草稿和附件。')}</p>
  </div>
}
