import type { ImapCommandResult } from '../../platform/imap/imap-connection'

const LIST_PREFIX = /^\* LIST \(([^)]*)\) (?:NIL|"(?:[^"\\\r\n]|\\["\\])*") (.+)$/i
const QUOTED = /^"((?:[^"\\\r\n]|\\["\\])*)"$/
const ATOM = /^[^\s(){}%*"\\\]]+$/
const MAX_MAILBOX_BYTES = 1024
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
const encoder = new TextEncoder()

export function iCloudImapUint32(value: string | null | undefined): number | null {
  if (!value || !/^[1-9]\d{0,9}$/.test(value)) return null
  const number = Number(value)
  return number <= 0xffff_ffff ? number : null
}

function listFields(line: string): { flags: string[]; field: string } | null {
  const match = LIST_PREFIX.exec(line)
  if (!match) return null
  return { flags: match[1].toLowerCase().split(' '), field: match[2] }
}

function validJunkName(name: string): boolean {
  return name.length > 0 && name.length <= MAX_MAILBOX_BYTES && !/[\x00-\x1f\x7f]/.test(name)
    && name.toUpperCase() !== 'INBOX' && encoder.encode(name).length <= MAX_MAILBOX_BYTES
}

export function findICloudJunkMailbox(result: ImapCommandResult, allowDefaultName = false): string | null {
  const names = new Set<string>()
  let tagged = false
  let defaultName: string | null = null
  const add = (flags: string[], name: string) => {
    const junk = flags.includes('\\junk')
    tagged ||= junk
    if (!validJunkName(name) || flags.some((flag) => ['\\noselect', '\\nonexistent', '\\trash'].includes(flag))) return
    if (junk) names.add(name)
    else if (name === 'Junk' && !flags.some((flag) => [
      '\\all', '\\archive', '\\drafts', '\\flagged', '\\important', '\\sent',
    ].includes(flag))) defaultName = name
  }
  for (const line of result.lines) {
    const parsed = listFields(line)
    if (!parsed) continue
    const { flags, field } = parsed
    const quoted = QUOTED.exec(field)
    const name = quoted ? quoted[1].replace(/\\(["\\])/g, '$1') : ATOM.test(field) ? field : ''
    add(flags, name)
  }
  for (const { line, data } of result.literals) {
    const parsed = listFields(line)
    if (!parsed || !/^\{\d+\}$/.test(parsed.field) || data.byteLength > MAX_MAILBOX_BYTES) continue
    try {
      add(parsed.flags, utf8.decode(data))
    } catch { /* 忽略无法安全引用的目录名 */ }
  }
  // 仅兼容已实际出现在 LIST 中的 Apple 默认目录；有标记冲突时不按名称猜测。
  if (tagged) return names.size === 1 ? [...names][0] : null
  return allowDefaultName ? defaultName : null
}

export function iCloudUidValidity(lines: string[]): number | null {
  for (const line of lines) {
    const match = /^(?:\*|A\d+) OK \[UIDVALIDITY (\d+)\]/i.exec(line)
    if (match) return iCloudImapUint32(match[1])
  }
  return null
}
