import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ImapCommandResult } from '../../platform/imap/imap-connection'
import { ICloudImapClient } from './icloud-imap'
import { findICloudJunkMailbox, iCloudImapUint32 } from './icloud-imap-mailbox'

const command = vi.hoisted(() => vi.fn<(value: string, status?: number) => Promise<ImapCommandResult>>())
vi.mock('../../platform/imap/imap-connection', () => ({
  ImapConnection: class { command = command },
}))

const mailbox = '* LIST (\\HasNoChildren \\Junk) "/" "Filtered Mail"'
const status = ['* 1 EXISTS', '* OK [UIDVALIDITY 908] UIDs valid']
const fetchLine = '* 1 FETCH (UID 42 FLAGS ())'
const data = new TextEncoder().encode('To: alias@icloud.com\r\nSubject: Test code\r\n\r\nCode 123456')
const response = (lines: string[], literals: ImapCommandResult['literals'] = []): ImapCommandResult => ({ lines, literals })

describe('iCloud junk mailbox discovery', () => {
  it('recognizes selectable special-use Junk names and handles quoted and literal fields', () => {
    expect(findICloudJunkMailbox(response([mailbox, '* LIST (\\Trash) "/" Trash']))).toBe('Filtered Mail')
    expect(findICloudJunkMailbox(response(['* LIST (\\jUnK) NIL "A \\"quote\\" \\\\ path"']))).toBe('A "quote" \\ path')
    const line = '* LIST (\\Junk) "/" {10}'
    expect(findICloudJunkMailbox(response([line], [{ line, data: new TextEncoder().encode('Spam Label') }]))).toBe('Spam Label')
  })

  it('does not assume folders named Junk or choose Trash, Inbox, unselectable or ambiguous matches', () => {
    expect(findICloudJunkMailbox(response([
      '* LIST () "/" Junk',
      '* LIST (\\Junk \\Trash) "/" Trash',
      '* LIST (\\Junk \\Noselect) "/" No',
      '* LIST (\\Junk) "/" INBOX',
      '* LIST (\\Junk) "/" "invalid\u0000name"',
    ]))).toBeNull()
    expect(findICloudJunkMailbox(response([mailbox, '* LIST (\\Junk) "/" Other']))).toBeNull()
  })

  it('only permits the exact listed Apple default as fallback when no Junk flag is present', () => {
    expect(findICloudJunkMailbox(response(['* LIST () "/" Junk']), true)).toBe('Junk')
    expect(findICloudJunkMailbox(response(['* LIST (\\Trash) "/" Junk']), true)).toBeNull()
    expect(findICloudJunkMailbox(response(['* LIST () "/" "Archive/Junk"']), true)).toBeNull()
    expect(findICloudJunkMailbox(response(['* LIST () "/" Junk', '* LIST (\\Junk \\Noselect) "/" No']), true)).toBeNull()
  })

  it('accepts only canonical non-zero IMAP unsigned 32-bit values', () => {
    expect(iCloudImapUint32('4294967295')).toBe(4294967295)
    for (const value of ['0', '042', '4294967296', '-1', '4e2', '1:9', '1\r\n']) {
      expect(iCloudImapUint32(value)).toBeNull()
    }
  })
})

describe('iCloud Junk read-only IMAP commands', () => {
  const client = new ICloudImapClient('test@icloud.com', 'placeholder')

  beforeEach(() => command.mockReset())

  it('runs recipient filtering and body search within Junk and returns its UIDVALIDITY', async () => {
    command.mockResolvedValueOnce(response([mailbox]))
      .mockResolvedValueOnce(response(status))
      .mockResolvedValueOnce(response(['* SEARCH 42']))
      .mockResolvedValueOnce(response([fetchLine], [{ line: fetchLine, data }]))
    const result = await client.listJunk(20, 0, 'Test code', 'alias@icloud.com')
    expect(result).toMatchObject({ uidValidity: 908, messages: [{ id: '42', subject: 'Test code', isRead: false }] })
    expect(command.mock.calls.map(([value]) => value)).toEqual([
      'LIST "" "*"', 'EXAMINE "Filtered Mail"', 'UID SEARCH HEADER To "alias@icloud.com" TEXT "Test code"',
      'UID FETCH 42 (UID FLAGS BODY.PEEK[]<0.65536>)',
    ])
  })

  it('uses extended LIST when the server advertises SPECIAL-USE and opens without writing Seen', async () => {
    command.mockResolvedValueOnce(response(['* LIST () "/" INBOX']))
      .mockResolvedValueOnce(response(['* CAPABILITY IMAP4rev1 SPECIAL-USE']))
      .mockResolvedValueOnce(response([mailbox]))
      .mockResolvedValueOnce(response(status))
      .mockResolvedValueOnce(response([], [{ line: fetchLine, data }]))
    await expect(client.getJunkMessage('42', 908)).resolves.toMatchObject({ body: 'Code 123456', isRead: false })
    expect(command.mock.calls.map(([value]) => value)).toEqual([
      'LIST "" "*"', 'CAPABILITY', 'LIST "" "*" RETURN (SPECIAL-USE)', 'EXAMINE "Filtered Mail"',
      'UID FETCH 42 (UID FLAGS BODY.PEEK[]<0.524288>)',
    ])
  })

  it('reads the exact listed Apple default when SPECIAL-USE is unavailable', async () => {
    command.mockResolvedValueOnce(response(['* LIST (\\HasNoChildren) "/" "Junk"']))
      .mockResolvedValueOnce(response(['* CAPABILITY IMAP4rev1']))
      .mockResolvedValueOnce(response(status))
      .mockResolvedValueOnce(response(['* SEARCH']))
    await expect(client.listJunk(20, 0, '', '')).resolves.toEqual({ uidValidity: 908, messages: [] })
    expect(command.mock.calls.map(([value]) => value)).toEqual([
      'LIST "" "*"', 'CAPABILITY', 'EXAMINE "Junk"', 'UID SEARCH ALL',
    ])
  })

  it('does not fetch when UIDVALIDITY changed', async () => {
    command.mockResolvedValueOnce(response([mailbox])).mockResolvedValueOnce(response(status))
    await expect(client.getJunkMessage('42', 907)).rejects.toMatchObject({ status: 409 })
    expect(command).toHaveBeenCalledTimes(2)
  })

  it('does not read Inbox for a missing Junk folder or a message that was moved', async () => {
    command.mockResolvedValueOnce(response(['* LIST () "/" Trash']))
      .mockResolvedValueOnce(response(['* CAPABILITY IMAP4rev1']))
    await expect(client.listJunk(20, 7, '', '')).rejects.toMatchObject({ status: 404 })
    expect(command).toHaveBeenCalledTimes(2)
    command.mockReset()
    command.mockResolvedValueOnce(response([mailbox])).mockResolvedValueOnce(response(status))
      .mockResolvedValueOnce(response([]))
    await expect(client.getJunkMessage('42', 908)).rejects.toMatchObject({ status: 404 })
    expect(command).toHaveBeenCalledTimes(3)
    expect(command.mock.calls.every(([value]) => !value.includes('INBOX') && !value.includes('STORE'))).toBe(true)
  })

  it('still selects Inbox and marks its unseen messages as read', async () => {
    command.mockResolvedValueOnce(response(status))
      .mockResolvedValueOnce(response([], [{ line: fetchLine, data }]))
      .mockResolvedValueOnce(response([]))
    await expect(client.getMessage('42')).resolves.toMatchObject({ isRead: true })
    expect(command.mock.calls.map(([value]) => value)).toEqual([
      'SELECT INBOX', 'UID FETCH 42 (UID FLAGS BODY.PEEK[]<0.524288>)', 'UID STORE 42 +FLAGS.SILENT (\\Seen)',
    ])
  })
})
