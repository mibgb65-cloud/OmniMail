import {
  ControlledSmtpClient,
  ControlledSmtpError,
  type SmtpEndpoint,
  type SmtpSocketFactory,
} from '../../shared/mail/smtp-client'
import type { CustomMailAccount } from './custom-mail-types'

export { ControlledSmtpError as CustomMailSmtpError }

function messageIdDomain(email: string): string {
  return email.slice(email.lastIndexOf('@') + 1) || 'localhost'
}

export function customMailSmtpEndpoint(
  account: Pick<CustomMailAccount,
    'smtpHost' | 'smtpPort' | 'smtpSecurity' | 'email'>,
): SmtpEndpoint {
  return {
    host: account.smtpHost,
    port: account.smtpPort,
    serviceLabel: '自定义邮箱',
    credentialLabel: 'SMTP 用户名和密码',
    messageIdDomain: messageIdDomain(account.email),
    auth: 'login',
    security: account.smtpSecurity,
  }
}

export class CustomMailSmtpClient extends ControlledSmtpClient {
  constructor(
    account: Pick<CustomMailAccount,
      'smtpHost' | 'smtpPort' | 'smtpSecurity' | 'smtpUsername' | 'smtpPassword' | 'email'>,
    socketFactory?: SmtpSocketFactory,
  ) {
    super(account.smtpUsername || account.email, account.smtpPassword,
      customMailSmtpEndpoint(account), socketFactory)
  }
}
