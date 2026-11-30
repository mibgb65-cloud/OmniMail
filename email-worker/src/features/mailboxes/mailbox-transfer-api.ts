import type { Env, SessionUser } from '../../app/types'
import { normalizeEmail, validEmail } from '../../shared/http/api-helpers'
import { canCreateMailbox } from './mailbox-api'
import { MAILBOX_ARCHIVE_DOMAIN, mailboxAddressIsArchive } from './mailbox-availability'
import { mailboxRequestObject } from './mailbox-request'

const TRANSFER_TTL = 3 * 86400
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const ACTIVE_ACCOUNT = "status = 'active' AND deleted_at IS NULL AND temporary_expires_at IS NULL AND role <> 'temporary'"
const OWNER_SOURCE = `m.is_hidden = 0 AND m.is_active = 1 AND m.is_primary = 0
  AND m.archive_of IS NULL AND m.expires_at IS NULL AND m.cleanup_job_id IS NULL`
const DOMAIN_ACTIVE = `EXISTS (SELECT 1 FROM domains d
  WHERE d.name = SUBSTR(m.address, INSTR(m.address, '@') + 1) AND d.is_active = 1)`
const transferUnavailable = '无法转移此邮箱。请核对接收方编号、邮箱状态、配额和待处理邮件。'

type TransferRow = {
  id: string
  address: string
  sender_id: string
  recipient_id: string
  include_history: number
  status: string
  created_at: number
  expires_at: number
}

function json(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } })
}

export async function listMailboxTransfers(env: Env, user: SessionUser): Promise<Response> {
  const now = Math.floor(Date.now() / 1000)
  const { results } = await env.DB.prepare(
    `SELECT id, address, sender_id, recipient_id, include_history, status, created_at, expires_at
       FROM mailbox_transfers WHERE sender_id = ? OR recipient_id = ?
       ORDER BY (status = 'pending' AND expires_at > ?) DESC, created_at DESC, id DESC LIMIT 50`,
  ).bind(user.id, user.id, now).all<TransferRow>()
  return json({ userId: user.id, transfers: results.map((item) => ({
    id: item.id,
    address: item.address,
    direction: item.sender_id === user.id ? 'outgoing' : 'incoming',
    includeHistory: Boolean(item.include_history),
    status: item.status === 'pending' && item.expires_at <= now ? 'expired' : item.status,
    createdAt: item.created_at,
    expiresAt: item.expires_at,
  })) })
}

export async function createMailboxTransfer(env: Env, user: SessionUser, request: Request, ip: string): Promise<Response> {
  if (!canCreateMailbox(user) || user.role === 'temporary') return json({ error: transferUnavailable }, 403)
  const body = await mailboxRequestObject(request)
  const address = normalizeEmail(typeof body.address === 'string' ? body.address : '')
  const recipient = typeof body.recipientId === 'string' ? body.recipientId.toLowerCase() : ''
  if (!validEmail(address) || /[\x00-\x1f\x7f]/.test(address) || mailboxAddressIsArchive(address)
    || !UUID.test(recipient) || recipient === user.id.toLowerCase() || typeof body.includeHistory !== 'boolean') {
    return json({ error: '邮箱转移参数无效。' }, 400)
  }
  const id = crypto.randomUUID()
  const batch = await env.DB.batch([
    env.DB.prepare(`UPDATE mailbox_transfers SET status = 'expired' WHERE address = ? AND status = 'pending'
      AND EXISTS (SELECT 1 FROM mailboxes WHERE address = mailbox_transfers.address AND user_id = ? AND is_hidden = 0)
      AND (expires_at <= unixepoch() OR NOT EXISTS (
        SELECT 1 FROM mailboxes m WHERE m.address = mailbox_transfers.address AND m.user_id = mailbox_transfers.sender_id
          AND m.generation = mailbox_transfers.generation AND m.is_hidden = 0))`).bind(address, user.id),
    env.DB.prepare(`INSERT OR IGNORE INTO mailbox_transfers
        (id, address, generation, sender_id, recipient_id, include_history, status, created_at, expires_at)
      SELECT ?, m.address, m.generation, m.user_id, ?, ?, 'pending', unixepoch(), unixepoch() + ?
        FROM mailboxes m WHERE m.address = ? AND m.user_id = ? AND ${OWNER_SOURCE} AND ${DOMAIN_ACTIVE}
        AND EXISTS (SELECT 1 FROM users WHERE id = m.user_id AND ${ACTIVE_ACCOUNT})
        AND EXISTS (SELECT 1 FROM users WHERE id = ? AND ${ACTIVE_ACCOUNT}
           AND (role IN ('super_admin', 'admin') OR can_create_mailboxes = 1))`)
      .bind(id, recipient, Number(body.includeHistory), TRANSFER_TTL, address, user.id, recipient),
    env.DB.prepare(`INSERT INTO audit_logs (user_id, action, target_id, ip, detail_json)
      SELECT sender_id, 'mailbox.transfer.request', address, ?, json_object('requestId', id, 'includeHistory', include_history)
      FROM mailbox_transfers WHERE id = ?`).bind(ip, id),
  ])
  return batch[1].meta.changes ? json({ id }, 201) : json({ error: transferUnavailable }, 409)
}

const picked = 'SELECT * FROM mailbox_transfers WHERE id = ? AND operation_id = ?'

export async function acceptMailboxTransfer(env: Env, user: SessionUser, id: string, ip: string): Promise<Response> {
  const operation = crypto.randomUUID()
  const archive = `${id}@${MAILBOX_ARCHIVE_DOMAIN}`
  // 先用条件更新作为事务闸门；后续每一步只认本次 operation_id。拒绝时整个批次无副作用。
  const result = await env.DB.batch([
    env.DB.prepare(`UPDATE mailbox_transfers AS t SET status = 'accepted', operation_id = ?
      WHERE t.id = ? AND t.recipient_id = ? AND t.status = 'pending' AND t.expires_at > unixepoch()
        AND EXISTS (SELECT 1 FROM mailboxes m WHERE m.address = t.address AND m.user_id = t.sender_id
          AND m.generation = t.generation AND ${OWNER_SOURCE} AND ${DOMAIN_ACTIVE})
        AND NOT EXISTS (SELECT 1 FROM messages ms WHERE ms.mailbox_address = t.address AND ms.status = 'processing')
        AND EXISTS (SELECT 1 FROM users s WHERE s.id = t.sender_id AND ${ACTIVE_ACCOUNT})
        AND EXISTS (SELECT 1 FROM mailboxes WHERE user_id = t.sender_id AND is_primary = 1 AND is_hidden = 0)
        AND EXISTS (SELECT 1 FROM users r WHERE r.id = t.recipient_id AND ${ACTIVE_ACCOUNT}
          AND (r.role IN ('super_admin', 'admin') OR r.can_create_mailboxes = 1)
          AND (r.role = 'super_admin' OR r.mailbox_limit > (
            SELECT COUNT(*) FROM mailboxes WHERE user_id = r.id AND is_hidden = 0 AND archive_of IS NULL))
          AND (t.include_history = 0 OR r.storage_quota_bytes = 0 OR r.storage_quota_bytes >= r.storage_used_bytes +
            COALESCE((SELECT SUM(quota_bytes) FROM messages WHERE mailbox_address = t.address), 0)))`)
      .bind(operation, id, user.id),
    env.DB.prepare(`INSERT INTO mailboxes (address, user_id, is_active, generation, archive_of)
      SELECT ?, t.sender_id, 0, ?, t.address FROM (${picked}) AS t
      WHERE t.include_history = 0 AND EXISTS (SELECT 1 FROM messages WHERE mailbox_address = t.address)`)
      .bind(archive, operation, id, operation),
    env.DB.prepare(`UPDATE messages AS m SET mailbox_address = ?, delivered_to = COALESCE(m.delivered_to, m.mailbox_address)
      WHERE m.mailbox_address = (SELECT address FROM (${picked}) WHERE include_history = 0)`)
      .bind(archive, id, operation),
    // 草稿始终属于原账号；迁到原主邮箱，附件不改对象键或配额归属。
    env.DB.prepare(`UPDATE mail_drafts AS d SET mailbox_address = (
        SELECT address FROM mailboxes WHERE user_id = d.user_id AND is_primary = 1 AND is_hidden = 0)
      WHERE EXISTS (SELECT 1 FROM (${picked}) AS t WHERE t.address = d.mailbox_address AND t.sender_id = d.user_id)`)
      .bind(id, operation),
    env.DB.prepare(`WITH selected AS (${picked}),
      usage AS (SELECT COALESCE(SUM(m.quota_bytes), 0) AS total FROM messages m
        JOIN selected t ON m.mailbox_address = t.address AND t.include_history = 1)
      UPDATE users SET storage_used_bytes = MAX(0, storage_used_bytes + (
        SELECT CASE WHEN users.id = recipient_id THEN total ELSE -total END FROM selected, usage)),
        updated_at = unixepoch()
      WHERE id IN (SELECT sender_id FROM selected UNION SELECT recipient_id FROM selected)
        AND EXISTS (SELECT 1 FROM selected WHERE include_history = 1)`).bind(id, operation),
    env.DB.prepare(`WITH selected AS (${picked}), target AS (
        SELECT t.*, NOT EXISTS (SELECT 1 FROM mailboxes WHERE user_id = t.recipient_id
          AND is_primary = 1 AND is_hidden = 0) AS needs_primary FROM selected t)
      UPDATE mailboxes SET user_id = (SELECT recipient_id FROM target), generation = ?, sort_order = 2147483647,
        is_primary = (SELECT needs_primary FROM target),
        category = CASE WHEN (SELECT needs_primary FROM target) THEN 'daily' ELSE category END
      WHERE address = (SELECT address FROM target)`).bind(id, operation, operation),
    env.DB.prepare(`INSERT INTO audit_logs (user_id, action, target_id, ip, detail_json)
      SELECT recipient_id, 'mailbox.transfer.accept', address, ?,
        json_object('requestId', id, 'senderId', sender_id, 'includeHistory', include_history)
      FROM (${picked})`).bind(ip, id, operation),
  ])
  return result[0].meta.changes ? json({ ok: true }) : json({ error: transferUnavailable }, 409)
}

export async function resolveMailboxTransfer(
  env: Env, user: SessionUser, id: string, request: Request, ip: string,
): Promise<Response> {
  if (!UUID.test(id)) return json({ error: '邮箱转移参数无效。' }, 400)
  const { action } = await mailboxRequestObject(request)
  if (action === 'accept') return acceptMailboxTransfer(env, user, id, ip)
  if (action !== 'decline' && action !== 'cancel') return json({ error: '邮箱转移参数无效。' }, 400)
  const status = action === 'decline' ? 'declined' : 'cancelled'
  const actor = action === 'decline' ? 'recipient_id' : 'sender_id'
  const operation = crypto.randomUUID()
  const result = await env.DB.batch([
    env.DB.prepare(`UPDATE mailbox_transfers SET status = ?, operation_id = ?
      WHERE id = ? AND ${actor} = ? AND status = 'pending' AND expires_at > unixepoch()`)
      .bind(status, operation, id, user.id),
    env.DB.prepare(`INSERT INTO audit_logs (user_id, action, target_id, ip, detail_json)
      SELECT ?, ?, address, ?, json_object('requestId', id) FROM (${picked})`)
      .bind(user.id, `mailbox.transfer.${action}`, ip, id, operation),
  ])
  return result[0].meta.changes ? json({ ok: true }) : json({ error: '转移请求不存在或已处理。' }, 404)
}
