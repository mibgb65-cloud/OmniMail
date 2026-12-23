import {
  AlertCircle,
  Check,
  Copy,
  Inbox,
  KeyRound,
  Mail,
  Plus,
  RefreshCw,
  Search,
  Send,
  Settings2,
  ShieldCheck,
  SquarePen,
  Unplug,
} from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  api,
  type CustomMailAccount,
  type CustomMailMessage,
} from '../../../shared/api'
import { errorMessage } from '../../../shared/api/errorMessage'
import { t } from '../../../shared/i18n'
import { notificationDeepLink } from '../../../shared/mail/notificationDeepLink'
import { parseICloudSender } from '../../../shared/mail/sender'
import { DangerConfirmDialog } from '../../../shared/ui/dialogs/DangerConfirmDialog'
import { ListScrollTopHeading } from '../../../shared/ui/mail-workspace/ListScrollTopHeading'
import { useMailListScroll } from '../../../shared/ui/mail-workspace/hooks/useMailListScroll'
import '../../../shared/ui/mail-workspace/styles/workspace.css'
import '../../linux-do-mail/styles/linux-do-mail.css'
import '../styles/custom-mail.css'
import {
  CustomDeliveryStatus,
  CustomMailEmpty,
  CustomMailReader,
  CustomMailSpinner,
} from './CustomMailReader'
import { CustomMailAccountDialog, type CustomAccountAction } from './CustomMailAccountDialog'
import { CustomMailComposeDialog, type CustomMailComposeInput } from './CustomMailComposeDialog'
import { CustomMailConnectDialog } from './CustomMailConnectDialog'
import { CustomMailSearchField } from './CustomMailSearchField'

type ComposeState = { initialTo?: string; initialSubject?: string } | null

export function CustomMailWorkspace({ remoteImagesEnabled, canSend }: {
  remoteImagesEnabled: boolean
  canSend: boolean
}) {
  const mailListScroll = useMailListScroll()
  const pendingDeepLink = useRef(notificationDeepLink('custom'))
  const [enabled, setEnabled] = useState(true)
  const [accounts, setAccounts] = useState<CustomMailAccount[]>([])
  const [accountId, setAccountId] = useState('')
  const [folder, setFolder] = useState<'inbox' | 'sent'>('inbox')
  const [searchInput, setSearchInput] = useState('')
  const [query, setQuery] = useState('')
  const [messages, setMessages] = useState<CustomMailMessage[]>([])
  const [opened, setOpened] = useState<CustomMailMessage | null>(null)
  const [loading, setLoading] = useState(true)
  const [listLoading, setListLoading] = useState(false)
  const [messageLoading, setMessageLoading] = useState(false)
  const [connecting, setConnecting] = useState(false)
  const [connectOpen, setConnectOpen] = useState(false)
  const [accountOpen, setAccountOpen] = useState(false)
  const [disconnectOpen, setDisconnectOpen] = useState(false)
  const [action, setAction] = useState<CustomAccountAction | 'send' | 'disconnect' | ''>('')
  const [compose, setCompose] = useState<ComposeState>(null)
  const [error, setError] = useState('')
  const [formError, setFormError] = useState('')
  const [accountError, setAccountError] = useState('')
  const [composeError, setComposeError] = useState('')
  const [notice, setNotice] = useState('')
  const listController = useRef<AbortController | null>(null)
  const messageController = useRef<AbortController | null>(null)

  const account = accounts.find(({ id }) => id === accountId) || null

  const loadAccounts = useCallback(async () => {
    try {
      const result = await api.customMailAccounts()
      setEnabled(result.enabled)
      setAccounts(result.accounts)
      setAccountId((current) => current && result.accounts.some(({ id }) => id === current)
        ? current : result.accounts[0]?.id || '')
    } catch (loadError) {
      setError(errorMessage(loadError))
    } finally {
      setLoading(false)
    }
  }, [])

  const loadMessages = useCallback(async () => {
    if (!accountId) return
    listController.current?.abort()
    const controller = new AbortController()
    listController.current = controller
    setListLoading(true)
    setError('')
    try {
      const result = folder === 'sent'
        ? await api.customMailSent(accountId, query, controller.signal)
        : await api.customMailInbox(accountId, query, controller.signal)
      if (!controller.signal.aborted) setMessages(result.messages)
    } catch (loadError) {
      if (!controller.signal.aborted) setError(errorMessage(loadError))
    } finally {
      if (!controller.signal.aborted) setListLoading(false)
    }
  }, [accountId, folder, query])

  useEffect(() => { void loadAccounts() }, [loadAccounts])
  useEffect(() => { void loadMessages() }, [loadMessages])
  useEffect(() => () => {
    listController.current?.abort()
    messageController.current?.abort()
  }, [])
  useEffect(() => {
    if (!notice) return
    const timer = window.setTimeout(() => setNotice(''), 3000)
    return () => window.clearTimeout(timer)
  }, [notice])

  const openMessage = useCallback(async (message: CustomMailMessage) => {
    if (!accountId) return
    messageController.current?.abort()
    const controller = new AbortController()
    messageController.current = controller
    setOpened(message)
    setMessageLoading(true)
    setError('')
    try {
      const result = folder === 'sent'
        ? await api.customMailSentMessage(accountId, message.id, controller.signal)
        : await api.customMailMessage(accountId, message.id, controller.signal)
      if (!controller.signal.aborted) {
        setOpened(result.message)
        setMessages((items) => items.map((item) => item.id === message.id
          ? { ...item, isRead: result.message.isRead ?? true }
          : item))
      }
    } catch (loadError) {
      if (!controller.signal.aborted) setError(errorMessage(loadError))
    } finally {
      if (!controller.signal.aborted) setMessageLoading(false)
    }
  }, [accountId, folder])

  useEffect(() => {
    const link = pendingDeepLink.current
    const message = link && messages.find(({ id }) => id === link.messageId)
    if (!message) return
    pendingDeepLink.current = null
    void openMessage(message)
  }, [messages, openMessage])

  const closeMessage = () => {
    messageController.current?.abort()
    setOpened(null)
    setMessageLoading(false)
  }

  function resetList() {
    closeMessage()
    listController.current?.abort()
    setMessages([])
    setError('')
  }

  function chooseAccount(nextId: string) {
    if (nextId === accountId) return
    resetList()
    setSearchInput('')
    setQuery('')
    setFolder('inbox')
    setAccountId(nextId)
  }

  function selectFolder(nextFolder: 'inbox' | 'sent') {
    if (nextFolder === folder) return
    resetList()
    setFolder(nextFolder)
  }

  function submitSearch() {
    const nextQuery = searchInput.trim()
    if (!nextQuery) return
    resetList()
    if (nextQuery === query) void loadMessages()
    else setQuery(nextQuery)
  }

  function clearSearch() {
    resetList()
    setSearchInput('')
    if (query) setQuery('')
    else void loadMessages()
  }

  async function connect(input: Parameters<typeof api.connectCustomMail>[0]) {
    setConnecting(true)
    setFormError('')
    try {
      const result = await api.connectCustomMail(input)
      setConnectOpen(false)
      await loadAccounts()
      setAccountId(result.account.id)
      setNotice(t('自定义邮箱已连接'))
    } catch (connectError) {
      setFormError(errorMessage(connectError))
    } finally {
      setConnecting(false)
    }
  }

  async function verify() {
    if (!account) return
    setAction('verify')
    setAccountError('')
    try {
      await api.verifyCustomMail(account.id)
      await loadAccounts()
      setNotice(t('账号验证成功'))
    } catch (verifyError) {
      setAccountError(errorMessage(verifyError))
      await loadAccounts()
    } finally {
      setAction('')
    }
  }

  async function rename(name: string) {
    if (!account) return
    setAction('rename')
    setAccountError('')
    try {
      await api.renameCustomMail(account.id, name)
      await loadAccounts()
      setNotice(t('账号名称已更新。'))
    } catch (renameError) {
      setAccountError(errorMessage(renameError))
    } finally {
      setAction('')
    }
  }

  async function updateCredential(input: { password?: string; smtpPassword?: string }) {
    if (!account) return
    setAction('credential')
    setAccountError('')
    try {
      await api.updateCustomMailCredential(account.id, input)
      await loadAccounts()
      setNotice(t('密码已验证并更新'))
    } catch (updateError) {
      setAccountError(errorMessage(updateError))
      await loadAccounts()
    } finally {
      setAction('')
    }
  }

  async function disconnect() {
    if (!account) return
    setAction('disconnect')
    setError('')
    try {
      await api.disconnectCustomMail(account.id)
      setDisconnectOpen(false)
      resetList()
      setSearchInput('')
      setQuery('')
      setFolder('inbox')
      setAccountOpen(false)
      setAccountId('')
      await loadAccounts()
      setNotice(t('自定义邮箱已断开'))
    } catch (disconnectError) {
      setError(errorMessage(disconnectError))
    } finally {
      setAction('')
    }
  }

  async function sendMessage(input: CustomMailComposeInput) {
    if (!account) return
    setAction('send')
    setComposeError('')
    try {
      await api.sendCustomMail(account.id, input)
      setCompose(null)
      setNotice(t('邮件已加入发送队列。'))
      if (folder === 'sent') void loadMessages()
    } catch (sendError) {
      setComposeError(errorMessage(sendError))
    } finally {
      setAction('')
    }
  }

  function openReply() {
    if (!opened || !canSend || !account?.smtpHost) return
    const sender = parseICloudSender(opened.from)
    setComposeError('')
    setCompose({
      initialTo: sender.address || opened.from,
      initialSubject: /^re:/i.test(opened.subject)
        ? opened.subject : `Re: ${opened.subject || t('无主题')}`,
    })
  }

  async function copyAddress() {
    if (!account) return
    try {
      await navigator.clipboard.writeText(account.email)
      setNotice(t('已复制：{address}', { address: account.email }))
    } catch {
      setError(t('无法访问剪贴板，请手动复制邮箱地址。'))
    }
  }

  const canCompose = canSend && Boolean(account?.smtpHost)

  return (
    <div className={`icloud-mail-view custom-mail-view${opened ? ' has-selection' : ''}`}>
      <section ref={mailListScroll.listPane} className="list-pane icloud-list-pane page-content-enter">
        <header className="list-header icloud-list-header">
          <div>{account ? <label className="linuxdo-current-account custom-mail-account-select">
            <span>{t('当前邮箱')}</span>
            <select value={account.id} disabled={listLoading}
              aria-label={t('选择自定义邮箱账号')}
              onChange={(event) => chooseAccount(event.target.value)}>
              {accounts.map((item) => <option key={item.id} value={item.id}>
                {item.name === item.email ? item.email : `${item.name} · ${item.email}`}
              </option>)}
            </select>
          </label> : <p className="eyebrow">CUSTOM MAIL · IMAP</p>}
            <ListScrollTopHeading title={t('自定义邮箱')} onScrollTop={mailListScroll.scrollToTop} /></div>
          {!loading && enabled && <div className="list-header__actions">
            {account && <span className={`linuxdo-status is-${account.status}`}>
              {account.status === 'active' ? <ShieldCheck size={13} /> : <AlertCircle size={13} />}
              {t(account.status === 'active' ? '已连接' : '需要验证')}
            </span>}
            <div className="icloud-header-action-buttons">
              {account ? <>
                <button className="button button--primary compose-trigger" type="button"
                  disabled={Boolean(action) || !canCompose}
                  onClick={() => { setComposeError(''); setCompose({}) }}
                  aria-label={t('新建自定义邮箱邮件')}
                  data-tooltip={t(!canSend ? '当前账户没有发信权限。'
                    : canCompose ? '新建自定义邮箱邮件' : '这个账号尚未配置 SMTP 发信服务器。')}>
                  <SquarePen size={17} />
                </button>
                <button className="icon-button" type="button" disabled={Boolean(action)}
                  onClick={() => void copyAddress()}
                  aria-label={t('复制邮箱地址：{address}', { address: account.email })}
                  data-tooltip={`${t('复制当前邮箱')} ${account.email}`}>
                  <Copy size={17} aria-hidden="true" />
                </button>
                <button className="icon-button" type="button" disabled={Boolean(action)}
                  onClick={() => { setAccountError(''); setAccountOpen(true) }}
                  aria-label={t('管理自定义邮箱账号')} data-tooltip={t('管理自定义邮箱账号')}>
                  <Settings2 size={17} />
                </button>
                <button className="icon-button" type="button" disabled={listLoading}
                  onClick={() => void loadMessages()}
                  aria-label={t(folder === 'sent' ? '刷新已发送' : '刷新收件箱')}
                  data-tooltip={t(folder === 'sent' ? '刷新已发送' : '刷新收件箱')}>
                  {listLoading ? <CustomMailSpinner /> : <RefreshCw size={17} />}
                </button>
              </> : null}
              <button className="icon-button" type="button"
                onClick={() => { setFormError(''); setConnectOpen(true) }}
                aria-label={t('添加自定义邮箱账号')} data-tooltip={t('添加自定义邮箱账号')}>
                <Plus size={17} />
              </button>
            </div>
          </div>}
        </header>

        {account && <div className="linuxdo-folder-switch" role="group" aria-label={t('邮箱文件夹')}>
          <button type="button" className={folder === 'inbox' ? 'is-active' : ''}
            aria-pressed={folder === 'inbox'} onClick={() => selectFolder('inbox')}>
            <Inbox size={15} aria-hidden="true" /><span>{t('收件箱')}</span>
          </button>
          <button type="button" className={folder === 'sent' ? 'is-active' : ''}
            aria-pressed={folder === 'sent'} onClick={() => selectFolder('sent')}>
            <Send size={15} aria-hidden="true" /><span>{t('已发送')}</span>
          </button>
        </div>}

        {account && <CustomMailSearchField value={searchInput} folder={folder} loading={listLoading}
          onChange={setSearchInput} onSubmit={submitSearch} onClear={clearSearch} />}

        {error && <p className="list-error" role="alert"><AlertCircle size={15} />{error}</p>}
        {loading ? <div className="icloud-loading"><CustomMailSpinner size={22} />
          {t('正在读取自定义邮箱账号…')}</div>
          : !enabled ? <CustomMailEmpty icon={<KeyRound size={24} />}
            title={t('自定义邮箱功能尚未启用')}
            description={t('在 Worker Variables & Secrets 中配置至少 32 字节的 MAIL_CREDENTIALS_KEY 或 CUSTOM_MAIL_CREDENTIALS_KEY，然后重新部署。')} />
          : !account ? <CustomMailEmpty icon={<Mail size={24} />} title={t('还没有连接自定义邮箱')}
            description={t('连接任意提供 IMAP 与 SMTP 的邮箱服务商，邮件会实时从服务器读取。')}
            action={<button className="button button--primary" type="button"
              onClick={() => { setFormError(''); setConnectOpen(true) }}>
              <Plus size={16} aria-hidden="true" />{t('连接自定义邮箱')}
            </button>} />
          : listLoading && !messages.length ? <div className="icloud-loading"><CustomMailSpinner />
            {t(query ? '正在搜索邮件…'
              : folder === 'sent' ? '正在读取已发送邮件…' : '正在读取收件箱…')}</div>
          : messages.length ? <div className="message-list-shell"><div className="message-list" role="listbox"
            aria-label={t(folder === 'sent' ? '自定义邮箱已发送邮件列表' : '自定义邮箱邮件列表')}>
            {messages.map((message) => {
              const active = opened?.id === message.id
              const sender = parseICloudSender(message.from)
              const outgoing = message.direction === 'outgoing'
              return <article className={`message-row${message.isRead === false ? ' is-unread' : ''}${active ? ' is-selected' : ''}`}
                role="option" aria-selected={active} key={message.id}>
                <button className="message-row__main" type="button" onClick={() => void openMessage(message)}>
                  <span className="message-row__top"><strong>{outgoing
                    ? message.to || t('未知收件人')
                    : sender.name || sender.address || t('未知发件人')}</strong>
                    <time>{message.date ? new Date(message.date).toLocaleDateString() : ''}</time></span>
                  <span className="message-row__subject">
                    <span className="message-row__subject-text">{message.subject || t('无主题')}</span>
                    {outgoing && <CustomDeliveryStatus message={message} />}
                  </span>
                  <span className="message-row__preview">{message.preview || t('暂无正文预览')}</span>
                </button>
                {message.isRead === false && <span className="message-row__unread-dot" aria-hidden="true" />}
              </article>
            })}
          </div></div> : query
            ? <CustomMailEmpty icon={<Search size={24} />} title={t('未找到相关邮件')}
              description={t('请尝试更换关键词，或清除搜索查看最近邮件。')} />
            : folder === 'sent'
            ? <CustomMailEmpty icon={<Send size={24} />} title={t('暂无已发送邮件')}
              description={t('通过自定义邮箱写信后，排队和投递状态会显示在这里。')} />
            : <CustomMailEmpty icon={<Inbox size={24} />} title={t('暂无自定义邮箱邮件')}
              description={t('INBOX 中暂时没有邮件，或账号凭据需要重新验证。')} />}
      </section>

      <main className="reader-pane icloud-reader-pane">
        <CustomMailReader message={opened} folder={folder} loading={messageLoading}
          remoteImagesEnabled={remoteImagesEnabled} onBack={closeMessage}
          onReply={opened && !opened.direction && canCompose ? openReply : undefined} />
      </main>

      {connectOpen && <CustomMailConnectDialog busy={connecting} error={formError}
        onCancel={() => setConnectOpen(false)} onSubmit={connect} />}
      {accountOpen && account && <CustomMailAccountDialog
        account={account}
        action={action === 'verify' || action === 'rename' || action === 'credential' ? action : ''}
        error={accountError} onCancel={() => setAccountOpen(false)} onVerify={verify}
        onRename={rename} onUpdateCredential={updateCredential}
        onRequestDisconnect={() => { setAccountOpen(false); setDisconnectOpen(true) }} />}
      {compose && account && <CustomMailComposeDialog email={account.email}
        initialTo={compose.initialTo} initialSubject={compose.initialSubject}
        busy={action === 'send'} error={composeError}
        onCancel={() => setCompose(null)} onSubmit={sendMessage} />}
      {disconnectOpen && account && <DangerConfirmDialog icon={Unplug}
        eyebrow="CUSTOM MAIL" title={t('断开自定义邮箱？')}
        description={t('账号 {email} 将从 OmniMail 中移除。', { email: account.email })}
        impactTitle={t('已保存的密文会被删除')}
        impactDescription={t('邮箱本身和服务器上的邮件不会受到影响。')}
        confirmLabel={t(action === 'disconnect' ? '正在断开…' : '断开账号')}
        busy={action === 'disconnect'} onCancel={() => setDisconnectOpen(false)}
        onConfirm={() => void disconnect()} />}
      {notice && <div className="toast" role="status"><Check size={16} />{notice}</div>}
    </div>
  )
}
