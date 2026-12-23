import { t } from '../../../shared/i18n'
import {
  SmtpComposeDialog,
  type SmtpComposeInput,
} from '../../../shared/ui/mail-workspace/SmtpComposeDialog'

export type CustomMailComposeInput = SmtpComposeInput

export function CustomMailComposeDialog({ email, initialTo, initialSubject,
  busy, error, onCancel, onSubmit }: {
  email: string
  initialTo?: string
  initialSubject?: string
  busy: boolean
  error: string
  onCancel: () => void
  onSubmit: (input: CustomMailComposeInput) => Promise<void>
}) {
  return <SmtpComposeDialog sender={email}
    title={t(initialTo ? '回复自定义邮箱邮件' : '新建自定义邮箱邮件')}
    providerLabel={t('自定义邮箱 SMTP')}
    deliveryNote={t('邮件将通过这个账号的 SMTP 服务器发出。')}
    initialTo={initialTo} initialSubject={initialSubject}
    busy={busy} error={error} onCancel={onCancel} onSubmit={onSubmit} />
}
