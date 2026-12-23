import { AlertCircle, Eye, EyeOff, KeyRound, LoaderCircle, ShieldCheck, X } from 'lucide-react'
import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { createPortal } from 'react-dom'
import type { CustomMailAccountInput, CustomMailSecurity } from '../../../shared/api'
import { t } from '../../../shared/i18n'
import '../styles/custom-mail.css'

const SECURITY_OPTIONS: Array<{ value: CustomMailSecurity; label: string }> = [
  { value: 'ssl', label: 'SSL/TLS' },
  { value: 'starttls', label: 'STARTTLS' },
  { value: 'none', label: '不加密' },
]

function defaultImapPort(security: CustomMailSecurity): number {
  return security === 'ssl' ? 993 : 143
}

function defaultSmtpPort(security: CustomMailSecurity): number {
  return security === 'ssl' ? 465 : 587
}

function portValue(raw: string): number | null {
  const port = Number(raw)
  return Number.isInteger(port) && port >= 1 && port <= 65535 ? port : null
}

export function CustomMailConnectDialog({ busy, error, onCancel, onSubmit }: {
  busy: boolean
  error: string
  onCancel: () => void
  onSubmit: (input: CustomMailAccountInput) => Promise<void>
}) {
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [passwordShown, setPasswordShown] = useState(false)
  const [imapHost, setImapHost] = useState('')
  const [imapPort, setImapPort] = useState('993')
  const [imapSecurity, setImapSecurity] = useState<CustomMailSecurity>('ssl')
  const [smtpEnabled, setSmtpEnabled] = useState(true)
  const [smtpHost, setSmtpHost] = useState('')
  const [smtpPort, setSmtpPort] = useState('465')
  const [smtpSecurity, setSmtpSecurity] = useState<CustomMailSecurity>('ssl')
  const [smtpUsername, setSmtpUsername] = useState('')
  const [smtpPassword, setSmtpPassword] = useState('')
  const [smtpPasswordShown, setSmtpPasswordShown] = useState(false)
  const titleId = useId()
  const descriptionId = useId()
  const dialogRef = useRef<HTMLElement>(null)
  const busyRef = useRef(busy)
  const cancelRef = useRef(onCancel)
  busyRef.current = busy
  cancelRef.current = onCancel

  useEffect(() => {
    const previousFocus = document.activeElement as HTMLElement | null
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const frame = requestAnimationFrame(() => {
      dialogRef.current?.querySelector<HTMLElement>('[data-modal-autofocus]')?.focus()
    })
    const keydown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busyRef.current) cancelRef.current()
    }
    window.addEventListener('keydown', keydown)
    return () => {
      cancelAnimationFrame(frame)
      document.body.style.overflow = previousOverflow
      window.removeEventListener('keydown', keydown)
      previousFocus?.focus()
    }
  }, [])

  function changeImapSecurity(next: CustomMailSecurity) {
    setImapSecurity(next)
    setImapPort(String(defaultImapPort(next)))
  }

  function changeSmtpSecurity(next: CustomMailSecurity) {
    setSmtpSecurity(next)
    setSmtpPort(String(defaultSmtpPort(next)))
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    const imap = portValue(imapPort)
    const smtp = portValue(smtpPort)
    if (imap === null || (smtpEnabled && smtp === null)) return
    await onSubmit({
      name: name.trim() || email.trim(),
      email: email.trim(),
      username: username.trim() || undefined,
      password,
      imapHost: imapHost.trim(),
      imapPort: imap,
      imapSecurity,
      smtpHost: smtpEnabled ? smtpHost.trim() : '',
      smtpPort: smtpEnabled ? smtp ?? undefined : undefined,
      smtpSecurity: smtpEnabled ? smtpSecurity : undefined,
      smtpUsername: smtpEnabled ? smtpUsername.trim() || undefined : undefined,
      smtpPassword: smtpEnabled ? smtpPassword || undefined : undefined,
    })
  }

  const ready = Boolean(email.trim() && password && imapHost.trim())
    && (!smtpEnabled || Boolean(smtpHost.trim()))

  return createPortal(
    <div className="icloud-modal-backdrop is-visible"
      onMouseDown={(event) => !busy && event.target === event.currentTarget && onCancel()}>
      <section ref={dialogRef} className="icloud-modal custom-mail-connect-dialog" role="dialog"
        aria-modal="true" aria-busy={busy} aria-labelledby={titleId}
        aria-describedby={descriptionId}>
        <header>
          <div><h2 id={titleId}>{t('连接自定义邮箱')}</h2>
            <p id={descriptionId}>{t('填写邮件服务商提供的 IMAP 与 SMTP 服务器信息。')}</p></div>
          <button className="icon-button" type="button" disabled={busy} onClick={onCancel}
            aria-label={t('关闭')}><X size={17} aria-hidden="true" /></button>
        </header>
        <form className="icloud-form custom-mail-form" onSubmit={(event) => void submit(event)}>
          <div className="custom-mail-grid">
            <label htmlFor="custom-mail-name"><span>{t('备注名称')}</span>
              <input id="custom-mail-name" data-modal-autofocus maxLength={60} disabled={busy}
                value={name} placeholder={t('例如：工作邮箱')}
                onChange={(event) => setName(event.target.value)} /></label>
            <label htmlFor="custom-mail-email"><span>{t('邮箱地址')}</span>
              <input id="custom-mail-email" type="email" required maxLength={254}
                autoComplete="off" spellCheck={false} disabled={busy} value={email}
                placeholder="name@example.com"
                onChange={(event) => setEmail(event.target.value)} /></label>
          </div>
          <label htmlFor="custom-mail-username"><span>{t('登录用户名（默认同邮箱地址）')}</span>
            <input id="custom-mail-username" maxLength={254} autoComplete="off" disabled={busy}
              value={username} placeholder={t('留空则使用邮箱地址')}
              onChange={(event) => setUsername(event.target.value)} /></label>
          <label htmlFor="custom-mail-password"><span>{t('IMAP 密码或授权码')}</span>
            <span className="linuxdo-password-field">
              <input id="custom-mail-password" type={passwordShown ? 'text' : 'password'} required
                maxLength={512} autoComplete="new-password" disabled={busy} value={password}
                onChange={(event) => setPassword(event.target.value)} />
              <button type="button" disabled={busy} aria-pressed={passwordShown}
                onClick={() => setPasswordShown((current) => !current)}
                aria-label={t(passwordShown ? '隐藏密码' : '显示密码')}>
                {passwordShown ? <EyeOff size={17} aria-hidden="true" />
                  : <Eye size={17} aria-hidden="true" />}
              </button>
            </span>
          </label>

          <fieldset className="custom-mail-group">
            <legend>{t('收信服务器（IMAP）')}</legend>
            <div className="custom-mail-grid custom-mail-grid--server">
              <label htmlFor="custom-mail-imap-host"><span>{t('服务器地址')}</span>
                <input id="custom-mail-imap-host" required maxLength={253} spellCheck={false}
                  autoComplete="off" disabled={busy} value={imapHost}
                  placeholder="imap.example.com"
                  onChange={(event) => setImapHost(event.target.value)} /></label>
              <label htmlFor="custom-mail-imap-port"><span>{t('端口')}</span>
                <input id="custom-mail-imap-port" type="number" required min={1} max={65535}
                  inputMode="numeric" disabled={busy} value={imapPort}
                  onChange={(event) => setImapPort(event.target.value)} /></label>
              <label htmlFor="custom-mail-imap-security"><span>{t('加密方式')}</span>
                <select id="custom-mail-imap-security" disabled={busy} value={imapSecurity}
                  onChange={(event) => changeImapSecurity(event.target.value as CustomMailSecurity)}>
                  {SECURITY_OPTIONS.map((option) => <option key={option.value} value={option.value}>
                    {option.value === 'none' ? t(option.label) : option.label}
                  </option>)}
                </select></label>
            </div>
          </fieldset>

          <label className="custom-mail-switch">
            <input type="checkbox" checked={smtpEnabled} disabled={busy}
              onChange={(event) => setSmtpEnabled(event.target.checked)} />
            <span>{t('同时配置发信服务器（SMTP）')}</span>
          </label>
          {smtpEnabled && <fieldset className="custom-mail-group">
            <legend>{t('发信服务器（SMTP）')}</legend>
            <div className="custom-mail-grid custom-mail-grid--server">
              <label htmlFor="custom-mail-smtp-host"><span>{t('服务器地址')}</span>
                <input id="custom-mail-smtp-host" required maxLength={253} spellCheck={false}
                  autoComplete="off" disabled={busy} value={smtpHost}
                  placeholder="smtp.example.com"
                  onChange={(event) => setSmtpHost(event.target.value)} /></label>
              <label htmlFor="custom-mail-smtp-port"><span>{t('端口')}</span>
                <input id="custom-mail-smtp-port" type="number" required min={1} max={65535}
                  inputMode="numeric" disabled={busy} value={smtpPort}
                  onChange={(event) => setSmtpPort(event.target.value)} /></label>
              <label htmlFor="custom-mail-smtp-security"><span>{t('加密方式')}</span>
                <select id="custom-mail-smtp-security" disabled={busy} value={smtpSecurity}
                  onChange={(event) => changeSmtpSecurity(event.target.value as CustomMailSecurity)}>
                  {SECURITY_OPTIONS.map((option) => <option key={option.value} value={option.value}>
                    {option.value === 'none' ? t(option.label) : option.label}
                  </option>)}
                </select></label>
            </div>
            <div className="custom-mail-grid">
              <label htmlFor="custom-mail-smtp-username"><span>{t('SMTP 用户名（默认同 IMAP）')}</span>
                <input id="custom-mail-smtp-username" maxLength={254} autoComplete="off"
                  disabled={busy} value={smtpUsername} placeholder={t('留空则使用同一用户名')}
                  onChange={(event) => setSmtpUsername(event.target.value)} /></label>
              <label htmlFor="custom-mail-smtp-password"><span>{t('SMTP 密码（默认同 IMAP）')}</span>
                <span className="linuxdo-password-field">
                  <input id="custom-mail-smtp-password" type={smtpPasswordShown ? 'text' : 'password'}
                    maxLength={512} autoComplete="new-password" disabled={busy} value={smtpPassword}
                    placeholder={t('留空则使用同一密码')}
                    onChange={(event) => setSmtpPassword(event.target.value)} />
                  <button type="button" disabled={busy} aria-pressed={smtpPasswordShown}
                    onClick={() => setSmtpPasswordShown((current) => !current)}
                    aria-label={t(smtpPasswordShown ? '隐藏密码' : '显示密码')}>
                    {smtpPasswordShown ? <EyeOff size={17} aria-hidden="true" />
                      : <Eye size={17} aria-hidden="true" />}
                  </button>
                </span></label>
            </div>
          </fieldset>}

          <p className="linuxdo-connect-note">
            <ShieldCheck size={15} aria-hidden="true" />
            {t('连接前会先登录 IMAP 与 SMTP 验证；凭据只会加密保存在 Worker 中。')}
          </p>
          {error && <p className="inline-error" role="alert">
            <AlertCircle size={15} aria-hidden="true" />{error}
          </p>}
          <footer>
            <button className="button button--secondary" type="button" disabled={busy}
              onClick={onCancel}>{t('取消')}</button>
            <button className="button button--primary" disabled={busy || !ready}>
              {busy ? <LoaderCircle className="spin" size={16} aria-hidden="true" />
                : <KeyRound size={16} aria-hidden="true" />}
              {t(busy ? '正在验证连接…' : '验证并连接')}
            </button>
          </footer>
        </form>
      </section>
    </div>,
    document.body,
  )
}
