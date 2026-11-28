import type { Env, SessionUser } from '../../app/types'
import { normalizeEmail, validEmail } from '../../shared/http/api-helpers'
import { canCreateMailbox } from './mailbox-api'
import { isMailboxCategory, mailboxUnexpired } from './mailbox-availability'
import { mailboxRequestObject } from './mailbox-request'

const eligible = `user_id = ? AND is_hidden = 0 AND is_primary = 0 AND archive_of IS NULL AND ${mailboxUnexpired()}`

export async function organizeMailboxes(env: Env, user: SessionUser, request: Request, ip: string): Promise<Response> {
  if (!canCreateMailbox(user)) return Response.json({ error: '当前账户没有管理邮箱的权限。' }, { status: 403 })
  const body = await mailboxRequestObject(request, 384 * 1024)
  const { action, category, addresses } = body
  if ((action !== 'categorize' && action !== 'reorder')
    || !isMailboxCategory(category)
    || !Array.isArray(addresses) || !addresses.length || addresses.length > (action === 'reorder' ? 500 : 100)) {
    return Response.json({ error: '批量整理参数无效。' }, { status: 400 })
  }
  const normalized: string[] = []
  for (const address of addresses) {
    if (typeof address !== 'string' || address.length > 254 || !validEmail(normalizeEmail(address))
      || /[\x00-\x1f\x7f]/.test(address)) {
      return Response.json({ error: '批量整理参数无效。' }, { status: 400 })
    }
    normalized.push(normalizeEmail(address))
  }
  if (new Set(normalized).size !== normalized.length) return Response.json({ error: '批量整理参数无效。' }, { status: 400 })

  const payload = JSON.stringify(normalized)
  const count = normalized.length
  // 整个选择必须仍属于该用户，任一记录不再满足条件就不更新；排序还必须覆盖当前完整分类。
  const statement = action === 'categorize'
    ? env.DB.prepare(`WITH requested AS (SELECT value AS address FROM json_each(?))
      UPDATE mailboxes SET category = ?, expires_at = CASE WHEN ? = 'temporary' THEN expires_at ELSE NULL END
      WHERE ${eligible} AND address IN (SELECT address FROM requested)
        AND (SELECT COUNT(*) FROM mailboxes WHERE ${eligible} AND address IN (SELECT address FROM requested)) = ?
      RETURNING address`)
      .bind(payload, category, category, user.id, user.id, count)
    : env.DB.prepare(`WITH requested AS (SELECT value AS address, key AS position FROM json_each(?))
      UPDATE mailboxes SET sort_order = (SELECT position FROM requested WHERE requested.address = mailboxes.address)
      WHERE ${eligible} AND category = ? AND address IN (SELECT address FROM requested)
        AND (SELECT COUNT(*) FROM mailboxes WHERE ${eligible} AND category = ?) = ?
        AND (SELECT COUNT(*) FROM mailboxes WHERE ${eligible} AND category = ?
          AND address IN (SELECT address FROM requested)) = ?
      RETURNING address`)
      .bind(payload, user.id, category, user.id, category, count, user.id, category, count)
  const [result] = await env.DB.batch([
    statement,
    env.DB.prepare(`INSERT INTO audit_logs (user_id, action, ip, detail_json)
      SELECT ?, ?, ?, json_object('category', ?, 'count', changes()) WHERE changes() > 0`)
      .bind(user.id, `mailbox.${action}`, ip, category),
  ])
  // D1 的 meta.changes 可能包含触发器写入；RETURNING 只统计实际整理的邮箱行。
  return result.results.length === count ? Response.json({ ok: true }) :
    Response.json({ error: '邮箱列表已变化，请刷新后重试。' }, { status: 409 })
}
