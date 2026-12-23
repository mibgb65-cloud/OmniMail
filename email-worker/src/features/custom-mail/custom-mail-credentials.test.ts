import { describe, expect, it } from 'vitest'
import {
  customMailCredentialsReady,
  decryptCustomMailCredential,
  encryptCustomMailCredential,
} from './custom-mail-credentials'
import type { Env } from '../../app/types'

const key = 'custom-mail-test-key-that-is-longer-than-thirty-two-bytes'
const env = { CUSTOM_MAIL_CREDENTIALS_KEY: key } as Env

describe('Custom Mail credential encryption', () => {
  it('uses the dedicated key and binds ciphertext to the account context', async () => {
    const context = 'user-1:custom-1:imap-password'
    const cipher = await encryptCustomMailCredential(env, 'app-password', context)

    expect(cipher).toMatch(/^v1\./)
    expect(cipher).not.toContain('app-password')
    await expect(decryptCustomMailCredential(env, cipher, context)).resolves.toBe('app-password')
    await expect(decryptCustomMailCredential(env, cipher, 'user-2:custom-1:imap-password'))
      .rejects.toThrow('Unable to decrypt')
    await expect(decryptCustomMailCredential(env, cipher, 'user-1:custom-1:smtp-password'))
      .rejects.toThrow('Unable to decrypt')
  })

  it('never exposes key material or ciphertext when decryption fails', async () => {
    const context = 'user-1:custom-1:imap-password'
    const cipher = await encryptCustomMailCredential(env, 'app-password', context)
    const other = { CUSTOM_MAIL_CREDENTIALS_KEY: `${key}-rotated` } as Env

    const error = await decryptCustomMailCredential(other, cipher, context).catch((e: Error) => e)
    expect(error).toBeInstanceOf(Error)
    expect((error as Error).message).toBe('Unable to decrypt Custom Mail credentials')
  })

  it('falls back to the shared MAIL_CREDENTIALS_KEY when no dedicated key exists', async () => {
    const shared = { MAIL_CREDENTIALS_KEY: key } as Env
    const cipher = await encryptCustomMailCredential(shared, 'app-password', 'ctx')

    expect(cipher).toMatch(/^v2\./)
    await expect(decryptCustomMailCredential(shared, cipher, 'ctx')).resolves.toBe('app-password')
    await expect(decryptCustomMailCredential(env, cipher, 'ctx')).rejects.toThrow('Unable to decrypt')
  })

  it('treats an empty optional SMTP password as empty on both sides', async () => {
    await expect(encryptCustomMailCredential(env, '', 'ctx')).resolves.toBe('')
    await expect(decryptCustomMailCredential(env, '', 'ctx')).resolves.toBe('')
  })

  it('requires at least 32 UTF-8 bytes', () => {
    expect(customMailCredentialsReady({ CUSTOM_MAIL_CREDENTIALS_KEY: 'short' } as Env)).toBe(false)
    expect(customMailCredentialsReady(env)).toBe(true)
    expect(customMailCredentialsReady({ MAIL_CREDENTIALS_KEY: key } as Env)).toBe(true)
    expect(customMailCredentialsReady({} as Env)).toBe(false)
  })
})
