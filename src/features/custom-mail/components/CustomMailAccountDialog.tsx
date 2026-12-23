import { AlertCircle, Eye, EyeOff, LoaderCircle, ShieldCheck, Trash2, X } from 'lucide-react'
import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { createPortal } from 'react-dom'
import type { CustomMailAccount } from '../../../shared/api'
import { t } from '../../../shared/i18n'
import '../styles/custom-mail.css'

export type CustomAccountAction = 'verify' | 'rename' | 'credential' | ''

export function CustomMailAccountDialog({
  account,
  action,
  error,
  onCancel,
  onVerify,
  onRename,
  onUpdateCredential,
  onRequestDisconnect,
}: {
  account: CustomMailAccount
  action: CustomAccountAction
  error: string
  onCancel: () => void
  onVerify: () => Promise<void>
  onRename: (name: string) => Promise<void>
  onUpdateCredential: (input: { password?: string; smtpPassword?: string }) => Promise<void>
  onRequestDisconnect: () => void
}) {
  const [name, setName] = useState(account.name)
  const [password, setPassword] = useState('')
  const [smtpPassword, setSmtpPassword] = useState('')
  const [shown, setShown] = useState(false)
  const [visible, setVisible] = useState(false)
  const titleId = useId()
  const descriptionId = useId()
  const dialogRef = useRef<HTMLElement>(null)
  const busy = Boolean(action)
  const busyRef = useRef(busy)
  const cancelRef = useRef(onCancel)
  busyRef.current = busy
  cancelRef.current = onCancel

  useEffect(() => {
    const previousFocus = document.activeElement as HTMLElement | null
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const frame = requestAnimationFrame(() => {
      setVisible(true)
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

  async function submitRename(event: FormEvent) {
    event.preventDefault()
    await onRename(name.trim())
  }

  async function submitCredential(event: FormEvent) {
    event.preventDefault()
    await onUpdateCredential({
      password: password || undefined,
      smtpPassword: smtpPassword || undefined,
    })
    setPassword('')
    setSmtpPassword('')
  }

  return createPortal(
    <div className={`icloud-modal-backdrop${visible ? ' is-visible' : ''}`}
      onMouseDown={(event) => !busy && event.target === event.currentTarget && onCancel()}>
      <section ref={dialogRef} className="icloud-modal custom-mail-connect-dialog" role="dialog"
        aria-modal="true" aria-busy={busy} aria-labelledby={titleId}
        aria-describedby={descriptionId}>
        <header>
          <div><h2 id={titleId}>{t('自定义邮箱账号管理')}</h2>
            <p id={descriptionId}>{t('验证连接、更新密码或断开当前邮箱。')}</p></div>
          <button className="icon-button" type="button" disabled={busy} onClick={onCancel}
            aria-label={t('关闭')}><X size={17} aria-hidden="true" /></button>
        </header>
        <div className="icloud-form custom-mail-form">
          <dl className="custom-mail-facts">
            <div><dt>{t('邮箱地址')}</dt><dd>{account.email}</dd></div>
            <div><dt>{t('收信服务器（IMAP）')}</dt>
              <dd>{`${account.imapHost}:${account.imapPort} · ${account.imapSecurity.toUpperCase()}`}</dd></div>
            <div><dt>{t('发信服务器（SMTP）')}</dt>
              <dd>{account.smtpHost
                ? `${account.smtpHost}:${account.smtpPort} · ${account.smtpSecurity.toUpperCase()}`
                : t('未配置，无法发信')}</dd></div>
            <div><dt>{t('状态')}</dt>
              <dd className={`custom-mail-state is-${account.status}`}>
                {t(account.status === 'active' ? '已连接' : '需要验证')}
                <small>{account.lastValidated
                  ? t('上次验证：{time}', { time: new Date(account.lastValidated).toLocaleString() })
                  : t('尚未验证')}</small>
              </dd></div>
          </dl>
          {account.lastError && <p className="inline-error" role="alert">
            <AlertCircle size={15} aria-hidden="true" />{account.lastError}
          </p>}

          <form className="custom-mail-inline-form" onSubmit={(event) => void submitRename(event)}>
            <label htmlFor="custom-mail-rename"><span>{t('备注名称')}</span>
              <input id="custom-mail-rename" data-modal-autofocus required maxLength={60}
                disabled={busy} value={name} onChange={(event) => setName(event.target.value)} /></label>
            <button className="button button--secondary" disabled={busy || !name.trim()
              || name.trim() === account.name}>
              {action === 'rename' && <LoaderCircle className="spin" size={16} aria-hidden="true" />}
              {t('保存名称')}
            </button>
          </form>

          <form className="custom-mail-inline-form" onSubmit={(event) => void submitCredential(event)}>
            <label htmlFor="custom-mail-new-password"><span>{t('新的 IMAP 密码或授权码')}</span>
              <span className="linuxdo-password-field">
                <input id="custom-mail-new-password" type={shown ? 'text' : 'password'} maxLength={512}
                  autoComplete="new-password" disabled={busy} value={password}
                  placeholder={t('留空表示不更新')} onChange={(event) => setPassword(event.target.value)} />
                <button type="button" disabled={busy} aria-pressed={shown}
                  onClick={() => setShown((current) => !current)}
                  aria-label={t(shown ? '隐藏密码' : '显示密码')}>
                  {shown ? <EyeOff size={17} aria-hidden="true" /> : <Eye size={17} aria-hidden="true" />}
                </button>
              </span></label>
            {account.smtpHost && <label htmlFor="custom-mail-new-smtp-password">
              <span>{t('新的 SMTP 密码')}</span>
              <input id="custom-mail-new-smtp-password" type={shown ? 'text' : 'password'} maxLength={512}
                autoComplete="new-password" disabled={busy} value={smtpPassword}
                placeholder={t('留空表示不更新')}
                onChange={(event) => setSmtpPassword(event.target.value)} /></label>}
            <button className="button button--secondary" disabled={busy || (!password && !smtpPassword)}>
              {action === 'credential' && <LoaderCircle className="spin" size={16} aria-hidden="true" />}
              {t('验证并更新密码')}
            </button>
          </form>

          <p className="linuxdo-connect-note">
            <ShieldCheck size={15} aria-hidden="true" />
            {t('新密码验证成功后才会替换已保存的密文。')}
          </p>
          {error && <p className="inline-error" role="alert">
            <AlertCircle size={15} aria-hidden="true" />{error}
          </p>}
          <footer>
            <button className="button button--danger" type="button" disabled={busy}
              onClick={onRequestDisconnect}>
              <Trash2 size={16} aria-hidden="true" />{t('断开账号')}
            </button>
            <button className="button button--primary" type="button" disabled={busy}
              onClick={() => void onVerify()}>
              {action === 'verify' && <LoaderCircle className="spin" size={16} aria-hidden="true" />}
              {t(action === 'verify' ? '正在验证连接…' : '立即验证')}
            </button>
          </footer>
        </div>
      </section>
    </div>,
    document.body,
  )
}
