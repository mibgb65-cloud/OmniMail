import type { MailboxAddress, MailboxCategory } from '../../../shared/api'

export const mailboxCategoryLabels = {
  daily: '日常使用',
  temporary: '临时使用',
  automation: '自动化使用',
} as const satisfies Record<MailboxCategory, string>

export const mailboxCategories = Object.keys(mailboxCategoryLabels) as MailboxCategory[]
export type MailboxCategoryFilter = MailboxCategory | 'all'

export function mailboxCategory(mailbox: MailboxAddress): MailboxCategory {
  return mailbox.category ?? 'daily'
}

export function filterMailboxes<T extends MailboxAddress>(
  mailboxes: T[],
  category: MailboxCategoryFilter,
  search: string,
): T[] {
  const query = search.trim().toLowerCase()
  return mailboxes.filter((mailbox) => (
    (category === 'all' || mailboxCategory(mailbox) === category)
    && (!query || mailbox.address.toLowerCase().includes(query) || Boolean(mailbox.archiveOf?.toLowerCase().includes(query)))
  ))
}
