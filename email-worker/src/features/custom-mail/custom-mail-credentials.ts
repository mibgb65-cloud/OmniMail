import { mailCredentialCipher } from '../../shared/security/mail-credentials'

// allowEmpty：SMTP 可选，未配置时 smtp_password 为空串，跳过加解密。
const credentials = mailCredentialCipher('CUSTOM_MAIL_CREDENTIALS_KEY', 'Custom Mail', true)

export const customMailCredentialsReady = credentials.ready
export const encryptCustomMailCredential = credentials.encrypt
export const decryptCustomMailCredential = credentials.decrypt
