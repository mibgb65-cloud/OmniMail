import { Inbox, Plus, Search, X } from 'lucide-react'
import { useRef } from 'react'
import type { MailboxCategory } from '../../../shared/api'
import { t } from '../../../shared/i18n'
import { mailboxCategories, mailboxCategoryLabels, type MailboxCategoryFilter } from '../model/mailboxCategories'
import '../styles/mailbox-categories.css'

const filterCategories = ['all', ...mailboxCategories] as const
const categoryButtonLabels = { all: '全部分类', ...mailboxCategoryLabels } as const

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

export function MailboxCategoryButtons<Category extends MailboxCategoryFilter>({
  label, options, value, disabled, onChange,
}: {
  label: string
  options: readonly Category[]
  value: Category
  disabled?: boolean
  onChange: (category: Category) => void
}) {
  return <div className="mailbox-filter-group" role="group" aria-label={label}>
    {options.map((option) => (
      <button key={option} type="button" aria-pressed={value === option} disabled={disabled}
        onClick={() => onChange(option)}>
        {t(categoryButtonLabels[option])}
      </button>
    ))}
  </div>
}

export function MailboxAddressFilters({ category, query, onCategory, onQuery }: {
  category: MailboxCategoryFilter
  query: string
  onCategory: (category: MailboxCategoryFilter) => void
  onQuery: (query: string) => void
}) {
  const searchRef = useRef<HTMLInputElement>(null)
  return <div className="mailbox-address-filters">
    <div className="mailbox-address-search">
      <Search size={16} aria-hidden="true" />
      <input ref={searchRef} type="search" aria-label={t('查找邮箱地址')} value={query} maxLength={254}
        placeholder={t('查找邮箱地址')} autoComplete="off"
        onChange={(event) => onQuery(event.target.value)} />
      {query && <button type="button" aria-label={t('清除搜索')} onClick={() => {
        searchRef.current?.focus()
        onQuery('')
      }}><X size={15} aria-hidden="true" /></button>}
    </div>
    <MailboxCategoryButtons label={t('筛选邮箱分类')} options={filterCategories} value={category} onChange={onCategory} />
  </div>
}

export function MailboxScopeEmpty({ onAdd }: { onAdd?: () => void }) {
  return <div className="mailbox-scope-empty">
    <span className="scope-icon"><Inbox size={16} aria-hidden="true" /></span>
    <div>
      <strong>{t('暂无可切换的邮箱')}</strong>
      <p>{t(onAdd ? '添加邮箱地址后，即可在这里搜索和切换。' : '启用的邮箱地址会在这里显示。')}</p>
    </div>
    {onAdd && <button className="button button--secondary button--small" type="button" onClick={onAdd}>
      <Plus size={15} aria-hidden="true" />{t('添加邮箱')}
    </button>}
  </div>
}
