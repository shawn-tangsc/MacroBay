import type { DatabaseSync } from 'node:sqlite'

import type { CandidateStatus } from '../contracts/candidate'

/** 博主帖高增速提醒的 we-media 自有账本保留期：7 天（由来源同步作业幂等清理）。 */
export const BLOGGER_GROWTH_ALERT_RETENTION_MS = 7 * 24 * 60 * 60 * 1_000

export type BloggerGrowthAlertCandidate = Readonly<{ id: string; status: CandidateStatus }>

export type BloggerGrowthAlertRecord = Readonly<{
  postKey: string
  candidateId: string
  speedPerHour: number
  alertedAt: number
  createdAt: number
}>

/** 在既有 `publish-board.sqlite` 幂等建表（we-media 拥有；不删不改旧表）。 */
export function createCandidateGrowthAlertSchema(database: DatabaseSync): void {
  database.exec(`
    create table if not exists we_media_blogger_growth_alert (
      post_key        text primary key,
      candidate_id    text not null,
      speed_per_hour  integer not null,
      alerted_at      integer not null,
      created_at      integer not null
    );
  `)
}

/** 已有候选（sourceRef=x-post:<id>）查 id 与当前状态；没有返回 undefined（不新建）。 */
export function findCandidateBySourceRef(database: DatabaseSync, sourceRef: string): BloggerGrowthAlertCandidate | undefined {
  const row = database.prepare(
    'select id, status from we_media_candidate where source_ref = ? order by entered_at asc, id asc limit 1'
  ).get(sourceRef) as { id?: unknown; status?: unknown } | undefined
  if (row === undefined || typeof row.id !== 'string' || typeof row.status !== 'string') return undefined
  return Object.freeze({ id: row.id, status: row.status as CandidateStatus })
}

export function hasBloggerGrowthAlert(database: DatabaseSync, postKey: string): boolean {
  return database.prepare('select 1 as found from we_media_blogger_growth_alert where post_key = ?').get(postKey) !== undefined
}

/** 成功后写账本（PK post_key；重复返回 false，不覆盖）。 */
export function recordBloggerGrowthAlert(database: DatabaseSync, input: BloggerGrowthAlertRecord): boolean {
  const result = database.prepare(
    `insert or ignore into we_media_blogger_growth_alert
       (post_key, candidate_id, speed_per_hour, alerted_at, created_at)
     values (?, ?, ?, ?, ?)`
  ).run(input.postKey, input.candidateId, input.speedPerHour, input.alertedAt, input.createdAt) as { changes?: number }
  return Number(result.changes ?? 0) > 0
}

/** 7 天清理（按 created_at 早于 now-7d 删最旧；只删自家账本）。 */
export function pruneBloggerGrowthAlerts(database: DatabaseSync, nowMs: number): number {
  const cutoff = nowMs - BLOGGER_GROWTH_ALERT_RETENTION_MS
  const result = database.prepare('delete from we_media_blogger_growth_alert where created_at < ?').run(cutoff) as { changes?: number }
  return Number(result.changes ?? 0)
}
