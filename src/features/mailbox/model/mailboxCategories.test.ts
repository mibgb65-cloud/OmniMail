import { describe, expect, it } from 'vitest'
import type { MailboxAddress } from '../../../shared/api'
import { filterMailboxes } from './mailboxCategories'

const all: MailboxAddress[] = [
  { address: 'owner@example.com', domain: 'example.com', isPrimary: true, isActive: true },
  { address: 'code@example.com', domain: 'example.com', isPrimary: false, isActive: true, category: 'temporary' },
  { address: 'batch@example.com', domain: 'example.com', isPrimary: false, isActive: true, category: 'automation' },
]

describe('mailbox category filters', () => {
  it('treats legacy addresses without a category as Everyday', () => {
    expect(filterMailboxes(all, 'daily', '')).toEqual([all[0]])
    expect(filterMailboxes(all, 'all', '')).toEqual(all)
  })

  it('combines category and case-insensitive address search without reordering', () => {
    expect(filterMailboxes(all, 'temporary', ' CODE@ ')).toEqual([all[1]])
    expect(filterMailboxes(all, 'automation', 'code')).toEqual([])
    expect(filterMailboxes(all, 'all', 'example.com')).toEqual(all)
  })
})
