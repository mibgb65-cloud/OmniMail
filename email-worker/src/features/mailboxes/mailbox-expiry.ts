import type { CleanupWorkflowParams, Env } from '../../app/types'

const RETRY_AFTER_SECONDS = 30 * 60
const PROCESSING_GRACE_SECONDS = 30 * 60
const CLAIM_LIMIT = 10

export async function finishMailboxCleanup(
  db: D1Database, mailbox: NonNullable<CleanupWorkflowParams['mailboxDeletion']>,
): Promise<void> {
  await db.batch([
    db.prepare(`DELETE FROM mailboxes
       WHERE address = ? AND user_id = ? AND is_primary = 0 AND is_hidden = 1
         AND cleanup_job_id IS NULL AND expiry_claim IS ? AND (? IS NOT NULL OR generation = ?)
         AND NOT EXISTS (SELECT 1 FROM messages WHERE mailbox_address = mailboxes.address)
         AND NOT EXISTS (SELECT 1 FROM mail_drafts WHERE mailbox_address = mailboxes.address)`)
      .bind(mailbox.address, mailbox.userId, mailbox.expiryClaim ?? null, mailbox.expiryClaim ?? null, mailbox.generation ?? ''),
    db.prepare(`INSERT INTO audit_logs (user_id, action, target_id, ip, detail_json)
       SELECT (SELECT id FROM users WHERE id = ?), ?, ?, 'workflow', '{"scheduledCleanup":true}'
       WHERE changes() = 1`)
      .bind(mailbox.requestedBy, mailbox.expiryClaim ? 'mailbox.expiry.delete' : 'mailbox.delete', mailbox.address),
  ])
}

// 每次先冻结地址再启动 Workflow。D1 保留领取凭证，入队失败或实例中断后由 Cron 续跑。
export async function scheduleExpiredMailboxes(env: Env, now: number): Promise<void> {
  const workflow = env.CLEANUP_WORKFLOW
  if (!workflow) return
  const retryCutoff = now - RETRY_AFTER_SECONDS
  const { results } = await env.DB.prepare(
    `SELECT address FROM mailboxes WHERE expires_at <= ? AND is_primary = 0 AND cleanup_job_id IS NULL
      AND (is_hidden = 0 OR expiry_claim IS NOT NULL) AND expiry_attempt_at <= ?
      ORDER BY expiry_attempt_at, expires_at LIMIT ?`,
  ).bind(now, retryCutoff, CLAIM_LIMIT).all<{ address: string }>()
  for (const { address } of results) {
    const claimed = await env.DB.prepare(
      `UPDATE mailboxes SET is_active = 0, is_hidden = 1,
          expiry_claim = COALESCE(expiry_claim, ?), expiry_attempt_at = ?
        WHERE address = ? AND expires_at <= ? AND is_primary = 0 AND cleanup_job_id IS NULL
          AND (is_hidden = 0 OR expiry_claim IS NOT NULL) AND expiry_attempt_at <= ?
        RETURNING user_id, expiry_claim, expires_at, generation`,
    ).bind(crypto.randomUUID(), now, address, now, retryCutoff)
      .first<{ user_id: string; expiry_claim: string; expires_at: number; generation: string }>()
    if (!claimed) continue
    // 给已入队邮件一个完成的窗口；窗口过后失败任务也会按用户预期被清理。
    if (claimed.expires_at + PROCESSING_GRACE_SECONDS > now && await env.DB.prepare(
      "SELECT 1 FROM messages WHERE mailbox_address = ? AND status = 'processing' LIMIT 1",
    ).bind(address).first()) {
      await env.DB.prepare('UPDATE mailboxes SET expiry_attempt_at = ? WHERE address = ? AND expiry_claim = ?')
        .bind(retryCutoff + 300, address, claimed.expiry_claim).run()
      continue
    }
    try {
      await workflow.create({
        id: `mailbox-expire-${claimed.expiry_claim}-${now}`,
        params: { startedAt: now, mailboxDeletion: {
          address, userId: claimed.user_id, requestedBy: claimed.user_id, expiryClaim: claimed.expiry_claim,
        } },
        retention: { successRetention: '3 days', errorRetention: '7 days' },
      })
      await env.DB.prepare(`UPDATE mailbox_transfers SET status = 'cancelled'
        WHERE address = ? AND sender_id = ? AND generation = ? AND status = 'pending'`)
        .bind(address, claimed.user_id, claimed.generation).run()
    } catch {
      // 已提交但响应丢失时不能解除冻结；后续清理仍以同一领取凭证保护。
      console.error('Unable to start expired mailbox cleanup; will retry')
    }
  }
}
