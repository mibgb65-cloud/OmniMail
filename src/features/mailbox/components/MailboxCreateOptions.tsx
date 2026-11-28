import { Clock3 } from 'lucide-react'
import { useId } from 'react'
import type { MailboxCategory } from '../../../shared/api'
import { t } from '../../../shared/i18n'
import { mailboxCategories } from '../model/mailboxCategories'
import { MailboxCategoryButtons } from './MailboxCategoryControls'

export function MailboxCreateOptions({
  category, autoExpire, days, validDays, disabled, onCategory, onAutoExpire, onDays,
}: {
  category: MailboxCategory
  autoExpire: boolean
  days: string
  validDays: boolean
  disabled: boolean
  onCategory: (category: MailboxCategory) => void
  onAutoExpire: (enabled: boolean) => void
  onDays: (days: string) => void
}) {
  const expiryHintId = useId()
  const durationHintId = useId()
  return <div className="mailbox-category-create">
    <span className="mailbox-create-label">{t('新邮箱分类')}</span>
    <MailboxCategoryButtons label={t('新邮箱分类')} options={mailboxCategories} value={category}
      disabled={disabled} onChange={onCategory} />
    {category === 'temporary' && <div className="mailbox-create-expiry">
      <button className="mailbox-create-expiry__toggle" type="button" role="switch" aria-checked={autoExpire}
        aria-label={t('到期后自动删除')} aria-describedby={expiryHintId} disabled={disabled}
        onClick={() => onAutoExpire(!autoExpire)}>
        <span className="mailbox-create-expiry__icon"><Clock3 size={17} aria-hidden="true" /></span>
        <span className="mailbox-create-expiry__copy">
          <strong>{t('到期后自动删除')}</strong>
          <span id={expiryHintId}>{t(autoExpire
            ? '到期后停止收发，并永久清理邮件、草稿和附件。'
            : '未开启时，临时邮箱不会自动删除。')}</span>
        </span>
        <span className="mailbox-create-expiry__thumb" aria-hidden="true" />
      </button>
      {autoExpire && <label className="mailbox-create-expiry__duration">
        <span className="mailbox-create-label">{t('有效期')}</span>
        <span className="mailbox-create-expiry__days">
          <input type="number" min={1} max={30} step={1} inputMode="numeric" required value={days}
            aria-label={t('新邮箱有效期（天）')} aria-describedby={durationHintId} aria-invalid={!validDays} disabled={disabled}
            onChange={(event) => onDays(event.target.value)} />
          <span aria-hidden="true">{t('天')}</span>
        </span>
        <small id={durationHintId} className={!validDays ? 'is-error' : undefined}>{t('1–30 天')}</small>
      </label>}
    </div>}
  </div>
}
