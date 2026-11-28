import { useId } from 'react'
import type { MailboxCategory } from '../../../shared/api'
import { t } from '../../../shared/i18n'
import { mailboxCategories, mailboxCategoryLabels, type MailboxCategoryFilter } from '../model/mailboxCategories'
import '../styles/mailbox-categories.css'

export function MailboxCategoryOptions() {
  return mailboxCategories.map((category) => (
    <option key={category} value={category}>{t(mailboxCategoryLabels[category])}</option>
  ))
}

export function MailboxCategorySelect({ label, value, disabled, onChange }: {
  label: string
  value: MailboxCategory
  disabled?: boolean
  onChange: (category: MailboxCategory) => void
}) {
  return <select className="mailbox-category-select" aria-label={label} value={value}
    disabled={disabled} onChange={(event) => onChange(event.target.value as MailboxCategory)}>
    <MailboxCategoryOptions />
  </select>
}

export function MailboxAddressFilters({ category, query, onCategory, onQuery }: {
  category: MailboxCategoryFilter
  query: string
  onCategory: (category: MailboxCategoryFilter) => void
  onQuery: (query: string) => void
}) {
  const id = useId()
  return <div className="mailbox-address-filters">
    <label htmlFor={id}>
      <span className="sr-only">{t('查找邮箱地址')}</span>
      <input id={id} type="search" value={query} maxLength={254}
        placeholder={t('查找邮箱地址')} autoComplete="off"
        onChange={(event) => onQuery(event.target.value)} />
    </label>
    <select className="mailbox-category-select" value={category} aria-label={t('筛选邮箱分类')}
      onChange={(event) => onCategory(event.target.value as MailboxCategoryFilter)}>
      <option value="all">{t('全部分类')}</option>
      <MailboxCategoryOptions />
    </select>
  </div>
}
