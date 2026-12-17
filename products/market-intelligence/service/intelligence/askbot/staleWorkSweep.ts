/**
 * 死账清单（2026-12-12 用户定：产品读账，祖师爷按事实补终态）。
 *
 * 这里是**只读**那一半：从殿（`agent_hall_work_log` 折叠行）找 `running` 且超过 30 分钟的行，
 * 再从账本（`publish_post` / 投递记录）判出事实：sent＝已发出、draft＝只有稿没投递、none＝没出稿。
 *
 * 触发点与调用（应用启动一次／频道回合前每小时一次）不在这里：那需要产品 bootstrap 把
 * 两个 store 暴露给触发点；本文件只保证「清单与事实」判得准、测得住。
 */
import type { PublishBoardStore } from '../store/publishBoardStore'
import type { WorkLogStore } from '../store/workLogStore'

export const STALE_RUNNING_MS = 30 * 60 * 1000
export const STALE_CHECK_INTERVAL_MS = 60 * 60 * 1000

export type StaleFact = 'sent' | 'draft' | 'none'

export type StaleWorkRow = Readonly<{
  workKey: string
  occurredAt: string
  fact: StaleFact
  groupName?: string
  /** 交给祖师爷的摘要（按事实写，不让它自己猜）。 */
  summary: string
  /** 证据（投递记录／群名／最后时刻），写终态时必填。 */
  evidenceRef: string
}>

export function shouldCheckStaleWork(lastCheckAt: number | undefined, now: number): boolean {
  return lastCheckAt === undefined || now - lastCheckAt >= STALE_CHECK_INTERVAL_MS
}

export function findStaleWorkRows(input: Readonly<{
  workLog: Pick<WorkLogStore, 'list'>
  board?: Pick<PublishBoardStore, 'getPost' | 'recentAttempts'>
  now: number
  staleMs?: number
  limit?: number
}>): readonly StaleWorkRow[] {
  const cutoff = input.now - (input.staleMs ?? STALE_RUNNING_MS)
  const items = input.workLog.list({ limit: input.limit ?? 100 }).items
  const rows: StaleWorkRow[] = []
  for (const item of items) {
    if (item.status !== 'running') continue
    const occurredAt = Date.parse(item.occurredAt)
    if (!Number.isFinite(occurredAt) || occurredAt >= cutoff) continue
    // 发没发看账本，不看群里有没有人喊。
    const requestKey = item.workKey.startsWith('askbot:') ? item.workKey.slice('askbot:'.length) : item.workKey
    const post = input.board?.getPost(requestKey) ?? null
    const attempts = (input.board?.recentAttempts?.(500) ?? []).filter((attempt) => attempt.postId === requestKey)
    const sent = attempts.some((attempt) => attempt.result === 'sent' || attempt.result === 'unconfirmed')
    const fact: StaleFact = sent ? 'sent' : post === null ? 'none' : 'draft'
    const groupName = (post as { groupName?: string } | null)?.groupName
    const at = item.occurredAt.replace('T', ' ').slice(0, 16)
    const summary = fact === 'sent'
      ? `已发出（账本有投递记录，${at}）`
      : fact === 'draft'
        ? `没发出去：没有投递记录，稿在群里 ${groupName ?? '（群名未知）'}`
        : '没出稿：账本里没有这一单的稿与投递'
    rows.push(Object.freeze({
      workKey: item.workKey, occurredAt: item.occurredAt, fact,
      ...(groupName === undefined ? {} : { groupName }),
      summary,
      evidenceRef: fact === 'sent' ? `delivery:${requestKey}:sent` : `publish_post:${requestKey}`
    }))
  }
  return rows
}

/** 交给祖师爷的一问（没有行就不调用）。它只按给定事实调 update_work_status，不重发、不催单。 */
export function staleWorkGoalOf(rows: readonly StaleWorkRow[]): string {
  return [
    '巡检：殿上有这些「进行中」超过 30 分钟的单。请按下面给的事实补终态（只补终态，不重发、不催单）：',
    ...rows.map((row) => `- ${row.workKey}｜${row.fact}｜${row.summary}｜证据：${row.evidenceRef}`),
    '用 update_work_status 一行一条：fact=sent → succeeded；draft/none → failed；summary 用上面那句，evidenceRef 用上面那条。'
  ].join('\n')
}
