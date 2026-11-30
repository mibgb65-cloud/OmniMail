import { normalizeEmail, validEmail } from '../../shared/http/api-helpers'
import type { Env, SessionUser } from '../../app/types'
import { isMailboxCategory, mailboxAddressIsArchive, mailboxLifetimeDays, mailboxUnexpired, type MailboxCategory } from './mailbox-availability'
import { mailboxRequestObject } from './mailbox-request'

interface MailboxRow {
  address: string
  is_primary: number
  is_active: number
  domain_active?: number
  category: MailboxCategory
  expires_at: number | null
  archive_of: string | null
  generation: string
  sort_order: number
}

const MAILBOX_COLUMNS = 'address, is_primary, is_active, category, expires_at, archive_of, generation, sort_order'
function validMailboxAddress(value: string): boolean {
  return validEmail(value) && !/[\x00-\x1f\x7f]/.test(value)
}

const PRIMARY_CATEGORY_ERROR = '主邮箱必须归入日常使用。'

function json(body: unknown, status = 200): Response {
  return Response.json(body, { status })
}

export function canCreateMailbox(user: SessionUser): boolean {
  return user.role === 'super_admin' || user.role === 'admin' || user.canCreateMailboxes
}

export function mailboxDomain(address: string): string {
  return address.slice(address.lastIndexOf('@') + 1).toLowerCase()
}

function mailboxJson(row: MailboxRow) {
  return {
    address: row.address,
    domain: mailboxDomain(row.address),
    isPrimary: Boolean(row.is_primary),
    isActive: Boolean(row.is_active),
    domainActive: row.domain_active === undefined ? true : Boolean(row.domain_active),
    category: row.category,
    expiresAt: row.expires_at,
    archiveOf: row.archive_of ?? undefined,
    sortOrder: row.sort_order,
  }
}

async function auditMailbox(
  env: Env,
  userId: string,
  action: string,
  address: string,
  ip: string,
): Promise<void> {
  await env.DB.prepare(
    `INSERT INTO audit_logs (user_id, action, target_id, ip, detail_json)
     VALUES (?, ?, ?, ?, '{}')`,
  ).bind(userId, action, address, ip).run()
}

export async function listMailboxes(env: Env, user: SessionUser): Promise<Response> {
  const { results } = await env.DB.prepare(
    `SELECT ${MAILBOX_COLUMNS},
            EXISTS (SELECT 1 FROM domains d WHERE d.name = LOWER(SUBSTR(address, INSTR(address, '@') + 1)) AND d.is_active = 1) AS domain_active
       FROM mailboxes
      WHERE user_id = ? AND is_hidden = 0 AND ${mailboxUnexpired()}
      ORDER BY is_primary DESC, sort_order, is_active DESC, address`,
  ).bind(user.id).all<MailboxRow>()
  return json({ mailboxes: results.map(mailboxJson) })
}

export async function addMailbox(
  env: Env,
  user: SessionUser,
  request: Request,
  ip: string,
): Promise<Response> {
  if (!canCreateMailbox(user)) return json({ error: '当前账户没有创建邮箱的权限。' }, 403)
  const body = await mailboxRequestObject(request)
  const address = normalizeEmail(typeof body.address === 'string' ? body.address : '')
  if (!validMailboxAddress(address)) return json({ error: '请输入有效的完整邮箱地址。' }, 400)
  if (mailboxAddressIsArchive(address)) return json({ error: '归档地址不能用于收发邮件。' }, 400)
  const requestedCategory = body.category
  if (requestedCategory !== undefined && !isMailboxCategory(requestedCategory)) {
    return json({ error: '邮箱分类无效。' }, 400)
  }
  const category = requestedCategory ?? null
  const expiresInDays = body.expiresInDays
  if (expiresInDays !== undefined && (category !== 'temporary' || !mailboxLifetimeDays(expiresInDays))) {
    return json({ error: '临时邮箱有效期必须为 1 至 30 天。' }, 400)
  }
  const expiresAt = mailboxLifetimeDays(expiresInDays) ? Math.floor(Date.now() / 1000) + expiresInDays * 86400 : null
  const existing = await env.DB.prepare(
    'SELECT address, user_id, is_primary, is_active, is_hidden, expires_at FROM mailboxes WHERE address = ?',
  ).bind(address).first<Pick<MailboxRow, 'is_primary' | 'is_active' | 'expires_at'> & { user_id: string; is_hidden: number }>()
  if (existing?.user_id && existing.user_id !== user.id) {
    return json({ error: '这个邮箱地址已属于其他账户。' }, 409)
  }
  if (existing?.is_hidden || (existing?.expires_at && existing.expires_at <= Math.floor(Date.now() / 1000))) {
    return json({ error: '邮箱状态已变化，请刷新后重试。' }, 409)
  }
  if (existing?.is_active) return json({ error: '这个邮箱地址已经启用。' }, 409)
  if (existing?.is_primary && category && category !== 'daily') return json({ error: PRIMARY_CATEGORY_ERROR }, 409)

  const domain = await env.DB.prepare(
    'SELECT is_active FROM domains WHERE name = ?',
  ).bind(mailboxDomain(address)).first<{ is_active: number }>()
  if (!domain?.is_active) {
    return json({ error: '这个域名尚未在系统设置中启用。' }, 403)
  }

  if (!existing) {
    const reservation = await env.DB.prepare(
      `SELECT 1 AS reserved FROM temporary_invites
        WHERE assigned_address = ? AND address_mode = 'assigned'
          AND revoked_at IS NULL AND expires_at > unixepoch() AND use_count = 0
        LIMIT 1`,
    ).bind(address).first<{ reserved: number }>()
    if (reservation) {
      return json({ error: '这个邮箱地址已由用户邀请预留。' }, 409)
    }
  }

  if (existing) {
    const updated = await env.DB.prepare(
      `UPDATE mailboxes SET is_active = 1, category = COALESCE(?, category),
          expires_at = CASE WHEN COALESCE(?, category) = 'temporary' THEN COALESCE(?, expires_at) ELSE NULL END
        WHERE address = ? AND user_id = ? AND is_hidden = 0
          AND ${mailboxUnexpired()} AND (is_primary = 0 OR COALESCE(?, 'daily') = 'daily')`,
    ).bind(category, category, expiresAt, address, user.id, category).run()
    if (!updated.meta.changes) return json({ error: '邮箱状态已变化，请刷新后重试。' }, 409)
  } else {
    const newCategory = category ?? 'daily'
    // 要创建非日常邮箱，必须先有日常主邮箱。检查与插入同一条语句，避免并发绕过。
    const inserted = await env.DB.prepare(
      `INSERT OR IGNORE INTO mailboxes (address, user_id, is_primary, is_active, category, expires_at, generation)
       SELECT ?, ?, CASE WHEN EXISTS (
         SELECT 1 FROM mailboxes WHERE user_id = ? AND is_hidden = 0 AND archive_of IS NULL
       ) THEN 0 ELSE 1 END, 1, ?, ?, ?
       WHERE (? = 'daily' OR EXISTS (
         SELECT 1 FROM mailboxes WHERE user_id = ? AND is_primary = 1 AND is_hidden = 0
       )) AND (? = 'super_admin' OR (
         SELECT COUNT(*) FROM mailboxes WHERE user_id = ? AND is_hidden = 0 AND archive_of IS NULL
       ) < ?)`,
    ).bind(address, user.id, user.id, newCategory, expiresAt, crypto.randomUUID(),
      newCategory, user.id, user.role, user.id, user.mailboxLimit).run()
    if (!inserted.meta.changes) {
      const conflict = await env.DB.prepare(
        'SELECT 1 AS found FROM mailboxes WHERE address = ?',
      ).bind(address).first<{ found: number }>()
      if (conflict) return json({ error: '这个邮箱地址刚刚被其他请求占用。' }, 409)
      if (newCategory !== 'daily' && !await env.DB.prepare(
        'SELECT 1 FROM mailboxes WHERE user_id = ? AND is_primary = 1 AND is_hidden = 0',
      ).bind(user.id).first()) {
        return json({ error: '请先创建日常主邮箱。' }, 409)
      }
      return json({ error: `最多可以创建 ${user.mailboxLimit} 个邮箱。` }, 403)
    }
  }
  const saved = await env.DB.prepare(
    `SELECT ${MAILBOX_COLUMNS} FROM mailboxes
      WHERE address = ? AND user_id = ?`,
  ).bind(address, user.id).first<MailboxRow>()
  if (!saved) return json({ error: '邮箱创建失败，请稍后重试。' }, 409)
  await auditMailbox(env, user.id, existing ? 'mailbox.enable' : 'mailbox.create', address, ip)
  return json({
    mailbox: mailboxJson(saved),
  }, existing ? 200 : 201)
}

export async function updateMailbox(
  env: Env,
  user: SessionUser,
  encodedAddress: string,
  request: Request,
  ip: string,
): Promise<Response> {
  if (!canCreateMailbox(user)) return json({ error: '当前账户没有管理邮箱的权限。' }, 403)
  let address = ''
  try {
    address = normalizeEmail(decodeURIComponent(encodedAddress))
  } catch {
    return json({ error: '邮箱地址格式无效。' }, 400)
  }
  if (!validMailboxAddress(address)) return json({ error: '邮箱地址格式无效。' }, 400)
  const body = await mailboxRequestObject(request)
  const { isActive, isPrimary, category, expiresInDays } = body
  const fields = [isActive !== undefined, isPrimary !== undefined, category !== undefined, expiresInDays !== undefined]
  if (fields.filter(Boolean).length !== 1
    || (isActive !== undefined && typeof isActive !== 'boolean')
    || (isPrimary !== undefined && isPrimary !== true)) {
    return json({ error: '邮箱更新内容无效。' }, 400)
  }
  if (category !== undefined && !isMailboxCategory(category)) return json({ error: '邮箱分类无效。' }, 400)
  if (expiresInDays !== undefined && expiresInDays !== null && !mailboxLifetimeDays(expiresInDays)) {
    return json({ error: '临时邮箱有效期必须为 1 至 30 天。' }, 400)
  }

  const mailbox = await env.DB.prepare(
    `SELECT ${MAILBOX_COLUMNS}
       FROM mailboxes WHERE address = ? AND user_id = ? AND is_hidden = 0 AND ${mailboxUnexpired()}`,
  ).bind(address, user.id).first<MailboxRow>()
  if (!mailbox) return json({ error: '邮箱地址不存在。' }, 404)
  if (mailbox.archive_of) return json({ error: '归档地址不能用于收发邮件。' }, 409)
  if (expiresInDays !== undefined) {
    if (mailbox.category !== 'temporary' || mailbox.is_primary) {
      return json({ error: '只有非主邮箱的临时分类可以设置有效期。' }, 409)
    }
    const expiresAt = mailboxLifetimeDays(expiresInDays) ? Math.floor(Date.now() / 1000) + expiresInDays * 86400 : null
    const updated = await env.DB.prepare(
      `UPDATE mailboxes SET expires_at = ?
        WHERE address = ? AND user_id = ? AND is_hidden = 0 AND category = 'temporary'
          AND is_primary = 0 AND ${mailboxUnexpired()}`,
    ).bind(expiresAt, address, user.id).run()
    if (!updated.meta.changes) return json({ error: '邮箱状态已变化，请刷新后重试。' }, 409)
    await auditMailbox(env, user.id, 'mailbox.expiry.change', address, ip)
    return json({ mailbox: mailboxJson({ ...mailbox, expires_at: expiresAt }) })
  }
  if (isMailboxCategory(category)) {
    if (mailbox.is_primary && category !== 'daily') return json({ error: PRIMARY_CATEGORY_ERROR }, 409)
    if (mailbox.category !== category) {
      const updated = await env.DB.prepare(
        `UPDATE mailboxes SET category = ?, expires_at = CASE WHEN ? = 'temporary' THEN expires_at ELSE NULL END
          WHERE address = ? AND user_id = ? AND is_hidden = 0
            AND ${mailboxUnexpired()} AND (is_primary = 0 OR ? = 'daily')`,
      ).bind(category, category, address, user.id, category).run()
      if (!updated.meta.changes) return json({ error: '邮箱状态已变化，请刷新后重试。' }, 409)
      await auditMailbox(env, user.id, 'mailbox.category.change', address, ip)
    }
    return json({ mailbox: mailboxJson({ ...mailbox, category, expires_at: category === 'temporary' ? mailbox.expires_at : null }) })
  }
  if (isPrimary === true) {
    if (!mailbox.is_active) {
      return json({ error: '只能将已启用的邮箱设为主邮箱。' }, 409)
    }
    if (mailbox.category !== 'daily') return json({ error: PRIMARY_CATEGORY_ERROR }, 409)
    if (!mailbox.is_primary) {
      const domain = await env.DB.prepare(
        'SELECT is_active FROM domains WHERE name = ?',
      ).bind(mailboxDomain(address)).first<{ is_active: number }>()
      if (!domain?.is_active) {
        return json({ error: '这个域名尚未在系统设置中启用。' }, 403)
      }
      const updated = await env.DB.prepare(
        `UPDATE mailboxes
            SET is_primary = CASE WHEN address = ? THEN 1 ELSE 0 END
          WHERE user_id = ? AND is_hidden = 0
            AND EXISTS (
              SELECT 1 FROM mailboxes target
               WHERE target.address = ? AND target.user_id = ?
                 AND target.is_active = 1 AND target.is_hidden = 0 AND target.category = 'daily'
            )`,
      ).bind(address, user.id, address, user.id).run()
      if (!updated.meta.changes) return json({ error: '邮箱状态已变化，请刷新后重试。' }, 409)
      await auditMailbox(env, user.id, 'mailbox.set_primary', address, ip)
    }
    return json({ mailbox: mailboxJson({ ...mailbox, is_primary: 1 }) })
  }
  if (mailbox.is_primary && !isActive) {
    return json({ error: '主邮箱不能停用。' }, 409)
  }
  if (isActive) {
    const domain = await env.DB.prepare(
      'SELECT is_active FROM domains WHERE name = ?',
    ).bind(mailboxDomain(address)).first<{ is_active: number }>()
    if (!domain?.is_active) {
      return json({ error: '这个域名尚未在系统设置中启用。' }, 403)
    }
  }

  const updated = await env.DB.prepare(
    `UPDATE mailboxes SET is_active = ? WHERE address = ? AND user_id = ?
      AND is_hidden = 0 AND (is_primary = 0 OR ? = 1) AND ${mailboxUnexpired()}`,
  ).bind(Number(isActive), address, user.id, Number(isActive)).run()
  if (!updated.meta.changes) return json({ error: '邮箱状态已变化，请刷新后重试。' }, 409)
  await auditMailbox(
    env,
    user.id,
    isActive ? 'mailbox.enable' : 'mailbox.disable',
    address,
    ip,
  )
  return json({
    mailbox: mailboxJson({ ...mailbox, is_active: Number(isActive) }),
  })
}

export async function deleteMailbox(
  env: Env,
  user: SessionUser,
  encodedAddress: string,
  ip: string,
): Promise<Response> {
  if (!canCreateMailbox(user)) return json({ error: '当前账户没有管理邮箱的权限。' }, 403)
  if (!env.CLEANUP_WORKFLOW) {
    return json({ error: '邮箱删除服务暂时不可用，请稍后重试。' }, 503)
  }
  let address = ''
  try {
    address = normalizeEmail(decodeURIComponent(encodedAddress))
  } catch {
    return json({ error: '邮箱地址格式无效。' }, 400)
  }
  const mailbox = await env.DB.prepare(
    `SELECT address, is_primary, is_active, generation
       FROM mailboxes WHERE address = ? AND user_id = ? AND is_hidden = 0 AND ${mailboxUnexpired()}`,
  ).bind(address, user.id).first<MailboxRow>()
  if (!mailbox) return json({ error: '邮箱地址不存在。' }, 404)
  if (mailbox.is_primary) return json({ error: '主邮箱不能删除。' }, 409)

  const hidden = await env.DB.prepare(
    `UPDATE mailboxes SET is_active = 0, is_hidden = 1
      WHERE address = ? AND user_id = ? AND is_primary = 0 AND is_hidden = 0
        AND generation = ? AND ${mailboxUnexpired()}`,
  ).bind(address, user.id, mailbox.generation ?? '').run()
  if (!hidden.meta.changes) return json({ error: '邮箱地址不存在。' }, 404)
  try {
    await env.CLEANUP_WORKFLOW.create({
      id: `mailbox-delete-${crypto.randomUUID()}`,
      params: {
        startedAt: Math.floor(Date.now() / 1000),
        mailboxDeletion: { address: mailbox.address, userId: user.id, requestedBy: user.id, generation: mailbox.generation ?? '' },
      },
      retention: { successRetention: '3 days', errorRetention: '7 days' },
    })
  } catch {
    await env.DB.prepare(
      `UPDATE mailboxes SET is_active = ?, is_hidden = 0
        WHERE address = ? AND user_id = ? AND is_primary = 0 AND generation = ? AND expiry_claim IS NULL`,
    ).bind(mailbox.is_active, address, user.id, mailbox.generation ?? '').run()
    return json({ error: '邮箱删除任务启动失败，请稍后重试。' }, 503)
  }
  await env.DB.prepare(`UPDATE mailbox_transfers SET status = 'cancelled'
     WHERE address = ? AND sender_id = ? AND generation = ? AND status = 'pending'`)
    .bind(address, user.id, mailbox.generation ?? '').run()
  await auditMailbox(env, user.id, 'mailbox.delete_scheduled', address, ip)
  return json({ ok: true }, 202)
}
