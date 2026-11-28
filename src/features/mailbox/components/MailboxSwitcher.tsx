import {
  ArrowLeft,
  ArrowLeftRight,
  AtSign,
  Check,
  ChevronDown,
  Globe2,
  Inbox,
  LoaderCircle,
  Plus,
  Settings2,
  X,
} from 'lucide-react'
import {
  type FormEvent,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
} from 'react'
import {
  api,
  type ManagedDomain,
  type MailboxAddress,
  type MailboxCategory,
  type MailboxScope,
} from '../../../shared/api'
import { t } from '../../../shared/i18n'
import { MailboxAddressOption } from './MailboxAddressOption'
import { MailboxDomainSelect } from './MailboxDomainSelect'
import { ManagedMailboxList } from './ManagedMailboxList'
import { MailboxAddressFilters, MailboxCategorySelect, MailboxScopeEmpty } from './MailboxCategoryControls'
import { MailboxTransferPanel } from './MailboxTransferPanel'
import { filterMailboxes, mailboxCategory, mailboxCategoryLabels, type MailboxCategoryFilter } from '../model/mailboxCategories'

const SWITCHER_EXIT_MS = 190

interface Props {
  mailboxes: MailboxAddress[]
  loaded: boolean
  domains: ManagedDomain[]
  scope: MailboxScope
  canManage: boolean
  onScopeChange: (scope: MailboxScope) => void
  onMailboxesChanged: () => Promise<void>
}

function errorMessage(error: unknown): string {
  return t(error instanceof Error ? error.message : '操作失败，请重试。')
}

function scopeMatches(scope: MailboxScope, type: MailboxScope['type'], value = ''): boolean {
  if (type === 'all') return scope.type === 'all'
  if (scope.type === 'all') return false
  return scope.type === type && scope.value === value
}

export function MailboxSwitcher({
  mailboxes,
  loaded,
  domains,
  scope,
  canManage,
  onScopeChange,
  onMailboxesChanged,
}: Props) {
  const [open, setOpen] = useState(false)
  const [panelVisible, setPanelVisible] = useState(false)
  const [managing, setManaging] = useState(false)
  const [showTransfers, setShowTransfers] = useState(false)
  const [localPart, setLocalPart] = useState('')
  const [domainName, setDomainName] = useState('')
  const [newCategory, setNewCategory] = useState<MailboxCategory>('daily')
  const [autoExpire, setAutoExpire] = useState(false)
  const [expiryDays, setExpiryDays] = useState('3')
  const [categoryChoice, setCategoryChoice] = useState<MailboxCategoryFilter | null>(null)
  const [query, setQuery] = useState('')
  const [busyAddress, setBusyAddress] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const triggerRef = useRef<HTMLButtonElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const closeTimerRef = useRef<number | null>(null)
  const openingRef = useRef(false)
  const onboardingShown = useRef(false)

  const activeMailboxes = useMemo(
    () => mailboxes.filter((mailbox) => mailbox.isActive),
    [mailboxes],
  )
  const archiveMailboxes = useMemo(() => mailboxes.filter((mailbox) => mailbox.archiveOf), [mailboxes])
  const autoExpiryEnabled = newCategory === 'temporary' && autoExpire
  const expiry = Number(expiryDays)
  const validExpiry = !autoExpiryEnabled || (Number.isInteger(expiry) && expiry >= 1 && expiry <= 30)
  const enabledDomains = useMemo(
    () => domains.filter((domain) => domain.isActive),
    [domains],
  )
  const hasCategorizedMailboxes = activeMailboxes.some((mailbox) => mailboxCategory(mailbox) !== 'daily')
  const categoryFilter = categoryChoice ?? (!managing && scope.type === 'category' ? scope.value
    : !managing && hasCategorizedMailboxes ? 'daily' : 'all')
  const visibleMailboxes = useMemo(
    () => filterMailboxes(managing ? mailboxes : activeMailboxes, categoryFilter, query),
    [activeMailboxes, categoryFilter, mailboxes, managing, query],
  )
  const filtering = categoryFilter !== 'all' || Boolean(query.trim())
  const hasPrimary = mailboxes.some((mailbox) => mailbox.isPrimary)
  const groups = useMemo(() => {
    const grouped = new Map<string, MailboxAddress[]>()
    for (const mailbox of visibleMailboxes) {
      const entries = grouped.get(mailbox.domain) || []
      entries.push(mailbox)
      grouped.set(mailbox.domain, entries)
    }
    return [...grouped.entries()].sort(([left], [right]) => left.localeCompare(right))
  }, [visibleMailboxes])
  const filters = <MailboxAddressFilters category={categoryFilter} query={query}
    onCategory={setCategoryChoice} onQuery={setQuery} />
  const foundArchives = categoryFilter === 'all' ? filterMailboxes(archiveMailboxes, 'all', query) : []
  const noMatches = filtering && !visibleMailboxes.length && (managing || !foundArchives.length)
    ? <p className="mailbox-manager-note" role="status">{t('没有匹配的邮箱地址。')}</p>
    : null
  const archiveScope = scope.type === 'mailbox' ? archiveMailboxes.find((mailbox) => mailbox.address === scope.value) : undefined
  const scopeLabel = archiveScope?.archiveOf ? t('地址归档：{address}', { address: archiveScope.archiveOf })
    : scope.type === 'all' ? t('所有邮箱') : scope.type === 'category' ? t(mailboxCategoryLabels[scope.value]) : scope.value
  const showOnboarding = useEffectEvent(show)
  function showManager() {
    setManaging(true); setError(''); setNotice('')
  }

  useEffect(() => {
    if (enabledDomains.some((domain) => domain.name === domainName)) return
    setDomainName(enabledDomains[0]?.name || '')
  }, [domainName, enabledDomains])

  useEffect(() => {
    if (onboardingShown.current || !loaded || !canManage || mailboxes.length) return
    onboardingShown.current = true
    showOnboarding()
    setManaging(true)
  }, [canManage, loaded, mailboxes.length])

  useEffect(() => {
    if (!panelVisible) return
    panelRef.current?.focus()
    function keydown(event: KeyboardEvent) {
      if (event.key === 'Escape') close()
      if (event.key !== 'Tab' || !panelRef.current) return
      const focusable = [...panelRef.current.querySelectorAll<HTMLElement>(
        'button:not(:disabled), input:not(:disabled), select:not(:disabled), [tabindex]:not([tabindex="-1"])',
      )]
      if (!focusable.length) return
      const first = focusable[0]
      const last = focusable[focusable.length - 1]
      if (event.shiftKey && (document.activeElement === first || document.activeElement === panelRef.current)) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault()
        first.focus()
      }
    }
    document.addEventListener('keydown', keydown)
    return () => document.removeEventListener('keydown', keydown)
  }, [panelVisible, managing, showTransfers])

  useEffect(() => {
    if (!open || !openingRef.current) return
    const frame = window.requestAnimationFrame(() => {
      if (!openingRef.current) return
      openingRef.current = false
      setPanelVisible(true)
    })
    return () => window.cancelAnimationFrame(frame)
  }, [open])

  useEffect(() => () => {
    if (closeTimerRef.current !== null) window.clearTimeout(closeTimerRef.current)
  }, [])

  function show() {
    if (closeTimerRef.current !== null) window.clearTimeout(closeTimerRef.current)
    closeTimerRef.current = null
    if (open) setPanelVisible(true)
    else {
      openingRef.current = true
      setOpen(true)
    }
  }

  function close() {
    if (closeTimerRef.current !== null) window.clearTimeout(closeTimerRef.current)
    openingRef.current = false
    setPanelVisible(false)
    triggerRef.current?.focus()
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    closeTimerRef.current = window.setTimeout(() => {
      setOpen(false)
      setManaging(false)
      setShowTransfers(false)
      setNewCategory('daily')
      setAutoExpire(false)
      setExpiryDays('3')
      setQuery('')
      setCategoryChoice(null)
      setError('')
      setNotice('')
      closeTimerRef.current = null
    }, reducedMotion ? 0 : SWITCHER_EXIT_MS)
  }

  function select(nextScope: MailboxScope) {
    onScopeChange(nextScope)
    close()
  }

  async function copyMailbox(address: string) {
    setError('')
    setNotice('')
    try {
      await navigator.clipboard.writeText(address)
      setNotice(t('已复制：{address}', { address }))
    } catch {
      setError(t('无法访问剪贴板，请手动复制邮箱地址。'))
    }
  }

  async function add(event: FormEvent) {
    event.preventDefault()
    const nextLocalPart = localPart.trim().toLowerCase()
    if (!nextLocalPart || !domainName || !validExpiry) return
    const nextAddress = `${nextLocalPart}@${domainName}`
    setBusyAddress(nextAddress)
    setError('')
    setNotice('')
    try {
      const category = hasPrimary ? newCategory : undefined
      const result = await api.addMailbox(nextAddress, category, autoExpiryEnabled && category === 'temporary' ? expiry : undefined)
      await onMailboxesChanged()
      setLocalPart('')
      setNotice(t('邮箱地址已启用'))
      onScopeChange({ type: 'mailbox', value: result.mailbox.address })
    } catch (addError) {
      setError(errorMessage(addError))
    } finally {
      setBusyAddress('')
    }
  }

  return (
    <div className="mailbox-switcher">
      <button
        ref={triggerRef}
        className="mailbox-scope-trigger"
        type="button"
        aria-haspopup="dialog"
        aria-expanded={panelVisible}
        onClick={() => panelVisible ? close() : show()}
      >
        <span>{t('当前邮箱')}</span>
        <strong>{scopeLabel}</strong>
        <ChevronDown size={14} aria-hidden="true" />
      </button>

      {open && (
        <>
          <button
            className={`switcher-backdrop${panelVisible ? ' is-open' : ''}`}
            type="button"
            tabIndex={-1}
            aria-hidden="true"
            onClick={close}
          />
          <div
            ref={panelRef}
            className={`mailbox-switcher__panel${panelVisible ? ' is-open' : ''}`}
            role="dialog"
            aria-modal="true"
            aria-hidden={!panelVisible}
            aria-labelledby="mailbox-switcher-title"
            data-state={panelVisible ? 'open' : 'closing'}
            tabIndex={-1}
          >
            <header className="switcher-header">
              {(managing || showTransfers) && (
                <button
                  className="icon-button icon-button--small"
                  type="button"
                  onClick={() => {
                    setManaging(false)
                    setShowTransfers(false)
                    setError('')
                    setNotice('')
                  }}
                  aria-label={t('返回邮箱选择')}
                >
                  <ArrowLeft size={17} />
                </button>
              )}
              <div>
                <small>{showTransfers ? 'MAILBOX TRANSFER' : managing ? 'SETTINGS' : 'MAILBOX SCOPE'}</small>
                <h2 id="mailbox-switcher-title">
                  {t(showTransfers ? '邮箱转移' : managing ? '管理邮箱地址' : '选择查看范围')}
                </h2>
              </div>
              <button
                className="icon-button icon-button--small"
                type="button"
                onClick={close}
                aria-label={t('关闭邮箱选择')}
              >
                <X size={17} />
              </button>
            </header>

            {showTransfers ? <div className="mailbox-manager">
              <MailboxTransferPanel mailboxes={mailboxes} canManage={canManage} onChanged={onMailboxesChanged} />
            </div> : managing ? (
              <div className="mailbox-manager">
                <form className="mailbox-add-form" onSubmit={add}>
                  {hasPrimary && <fieldset className="mailbox-category-create">
                    <legend className="sr-only">{t('新邮箱分类')}</legend>
                    <MailboxCategorySelect label={t('新邮箱分类')} value={newCategory}
                      onChange={setNewCategory} disabled={Boolean(busyAddress)} />
                    {newCategory === 'temporary' && <>
                      <label className="mailbox-check"><input type="checkbox" checked={autoExpire}
                        disabled={Boolean(busyAddress)} onChange={(event) => setAutoExpire(event.target.checked)} />
                        {t('到期后自动删除')}</label>
                      {autoExpire ? <>
                        <input className="mailbox-expiry-days" type="number" min={1} max={30} value={expiryDays}
                          aria-label={t('新邮箱有效期（天）')} onChange={(event) => setExpiryDays(event.target.value)} required />
                        <p className="mailbox-category-note">{t('到期后停止收发，并永久清理邮件、草稿和附件。')}</p>
                      </> : <p className="mailbox-category-note">{t('临时分类的邮箱不会自动删除。')}</p>}
                    </>}
                  </fieldset>}
                  <label htmlFor="new-mailbox-local-part">{t('新增邮箱地址')}</label>
                  <div>
                    <AtSign size={16} />
                    <input
                      id="new-mailbox-local-part"
                      type="text"
                      value={localPart}
                      onChange={(event) => setLocalPart(event.target.value)}
                      placeholder="hello"
                      autoComplete="off"
                      required
                    />
                    <span className="mailbox-domain-separator">@</span>
                    <MailboxDomainSelect
                      value={domainName}
                      domains={enabledDomains}
                      disabled={!enabledDomains.length}
                      onChange={setDomainName}
                    />
                    <button
                      className="button button--primary button--small"
                      type="submit"
                      disabled={Boolean(busyAddress) || !localPart.trim() || !domainName || !validExpiry}
                    >
                      {busyAddress === `${localPart.trim().toLowerCase()}@${domainName}`
                        ? <LoaderCircle className="spin" size={15} />
                        : <Plus size={15} />}
                      {t('添加')}
                    </button>
                  </div>
                </form>
                <p className="mailbox-manager-note">
                  {t(enabledDomains.length
                    ? '只能在系统设置中已启用的域名下创建邮箱。'
                    : '系统尚未启用可创建邮箱的域名，请联系管理员。')}
                </p>

                {mailboxes.length > 0 && filters}
                {noMatches}
                <ManagedMailboxList
                  mailboxes={visibleMailboxes}
                  scope={scope}
                  orderCategory={query.trim() ? 'all' : categoryFilter}
                  disabled={Boolean(busyAddress)}
                  onMailboxesChanged={onMailboxesChanged}
                  onScopeChange={onScopeChange}
                  onOpenArchive={(address) => select({ type: 'mailbox', value: address })}
                  onError={setError}
                  onNotice={setNotice}
                />
              </div>
            ) : (
              <div className="mailbox-scope-list">
                <button
                  className={`mailbox-scope-overview${scopeMatches(scope, 'all') ? ' is-selected' : ''}`}
                  type="button"
                  aria-pressed={scopeMatches(scope, 'all')}
                  onClick={() => select({ type: 'all' })}
                >
                  <span className="scope-icon"><Inbox size={17} /></span>
                  <span>
                    <strong>{t('所有邮箱')}</strong>
                    <small>{t('{count} 个启用地址', { count: activeMailboxes.length })}</small>
                  </span>
                  {scopeMatches(scope, 'all') && <Check size={16} />}
                </button>

                {!loaded ? <p className="mailbox-manager-note" role="status">{t('正在读取邮箱地址…')}</p>
                  : activeMailboxes.length || archiveMailboxes.length ? filters
                    : <MailboxScopeEmpty onAdd={canManage && enabledDomains.length ? showManager : undefined} />}
                {noMatches}
                {categoryFilter !== 'all' && !query.trim() && <button type="button"
                  className={scopeMatches(scope, 'category', categoryFilter) ? 'is-selected' : ''}
                  aria-pressed={scopeMatches(scope, 'category', categoryFilter)}
                  onClick={() => select({ type: 'category', value: categoryFilter })}>
                  <span className="scope-icon"><Inbox size={17} /></span>
                  <span><strong>{t('查看分类邮件：{category}', { category: t(mailboxCategoryLabels[categoryFilter]) })}</strong></span>
                </button>}
                {foundArchives.map((mailbox) => (
                  <button key={mailbox.address} type="button" aria-pressed={scopeMatches(scope, 'mailbox', mailbox.address)}
                    onClick={() => select({ type: 'mailbox', value: mailbox.address })}>
                    <span className="scope-icon"><Inbox size={17} /></span>
                    <span><strong>{mailbox.archiveOf}</strong><small>{t('地址归档 · 不收发邮件')}</small></span>
                  </button>
                ))}
                {groups.map(([domain, addresses]) => (
                  <section className="mailbox-domain-group" key={domain}>
                    {filtering ? <h3 className="mailbox-category-domain">{domain}</h3> : <button
                      className={scopeMatches(scope, 'domain', domain) ? 'is-selected' : ''}
                      type="button"
                      aria-pressed={scopeMatches(scope, 'domain', domain)}
                      onClick={() => select({ type: 'domain', value: domain })}
                    >
                      <span className="scope-icon"><Globe2 size={17} /></span>
                      <span>
                        <strong>{domain}</strong>
                        <small>{t('{count} 个邮箱地址', { count: addresses.length })}</small>
                      </span>
                      {scopeMatches(scope, 'domain', domain) && <Check size={16} />}
                    </button>}
                    <div className="mailbox-address-list">
                      {addresses.map((mailbox) => <MailboxAddressOption
                        key={mailbox.address}
                        mailbox={mailbox}
                        selected={scopeMatches(scope, 'mailbox', mailbox.address)}
                        onSelect={() => select({ type: 'mailbox', value: mailbox.address })}
                        onCopy={() => void copyMailbox(mailbox.address)}
                      />)}
                    </div>
                  </section>
                ))}
              </div>
            )}
            {(error || notice) && (
              <p
                className={`switcher-feedback${error ? ' is-error' : ''}${!managing && !showTransfers ? ' is-above-footer' : ''}`}
                role={error ? 'alert' : 'status'} onAnimationEnd={(event) => { if (event.animationName === 'switcher-feedback-out') setNotice('') }}
              >
                {error || notice}
              </p>
            )}
            {!managing && !showTransfers && (
              <footer className="switcher-footer">
                <button className="button button--secondary button--small" type="button"
                  onClick={() => { setShowTransfers(true); setError(''); setNotice('') }}>
                  <ArrowLeftRight size={16} aria-hidden="true" />{t('邮箱转移')}
                </button>
                {canManage && (
                <button
                  type="button"
                  onClick={showManager}
                >
                  <Settings2 size={16} />
                  {t('管理邮箱地址')}
                </button>
                )}
              </footer>
            )}
          </div>
        </>
      )}
    </div>
  )
}
