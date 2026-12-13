import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'

import { openSqliteDatabase } from '@platform/storage/sqlite/openSqliteDatabase'

import {
  NEWS_DEEP_REVIEW_DAILY_CAP,
  type NewsDeepReviewPackage
} from '../../../contracts/newsDeepReviewPackage'

/**
 * 深评选题包落库（一次转出 = 一行；`over-cap` 是「这次没转」的记录，不是包）。
 *
 * 状态只有两档：
 * - `transferred`：包已交给巳蛇线（`payload_json` 是整包，`picked_at` 空 = 待取）；
 * - `over-cap`：当天已经转满 `NEWS_DEEP_REVIEW_DAILY_CAP` 条，**不排队**，只留一条记录说明原因。
 *
 * 读侧：
 * - 巳蛇线按 `listPending()` 取「已转出、还没被取走」的包，取走后调 `markPicked`；
 * - 殿行标记只看 `isTransferred(runId)`——那一行是不是转出过深评，不靠猜。
 *
 * 幂等：一个运行只允许一行（`run_id` 唯一）。重复调用返回第一次那行的结果，不再追加、
 * 也不在第二天重试（转出是「一次性决定」，不是队列）。
 */
export type NewsDeepReviewTransferState = 'transferred' | 'over-cap'

export type NewsDeepReviewTransferResult = Readonly<{
  state: NewsDeepReviewTransferState
  packageId: string
  dayKey: string
  transferredToday: number
  reasonCode: 'transferred' | 'daily-cap-reached'
}>

export type NewsDeepReviewPending = Readonly<{
  packageId: string
  package: NewsDeepReviewPackage
}>

/**
 * 读者时区里的日键 `YYYY-MM-DD`（与巡榜/日报同一个 Intl en-CA 口径）。
 * 上限按本地日算：转出通常发生在本地傍晚到夜间，用 UTC 日会把两天的额度错位。
 */
export function deepReviewDayKeyOf(instant: string, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit'
  }).formatToParts(new Date(Date.parse(instant)))
  const read = (type: Intl.DateTimeFormatPartTypes): string =>
    parts.find((part) => part.type === type)?.value ?? ''
  return `${read('year')}-${read('month')}-${read('day')}`
}

export function createNewsDeepReviewStore(filePath: string) {
  if (filePath !== ':memory:') mkdirSync(dirname(filePath), { recursive: true })
  const db: DatabaseSync = openSqliteDatabase(filePath)
  db.exec('pragma journal_mode = wal;')
  db.exec(`
    create table if not exists news_deep_review_package (
      package_id text primary key,
      run_id text not null unique,
      item_id text not null,
      created_at text not null,
      day_key text not null,
      state text not null,
      reason_code text not null,
      reason_text text,
      payload_json text,
      picked_at text,
      picked_by text
    );
    create index if not exists news_deep_review_package_day on news_deep_review_package (day_key, state);
  `)
  const countTransferred = (dayKey: string): number => {
    const row = db.prepare(`select count(*) as n from news_deep_review_package where day_key = ? and state = 'transferred'`)
      .get(dayKey) as { n?: number } | undefined
    return Number(row?.n ?? 0)
  }
  const rowOfRun = (runId: string): Record<string, unknown> | undefined =>
    db.prepare('select * from news_deep_review_package where run_id = ?').get(runId) as Record<string, unknown> | undefined
  const resultOfRow = (row: Record<string, unknown>): NewsDeepReviewTransferResult => {
    const dayKey = String(row.day_key)
    return {
      state: row.state === 'transferred' ? 'transferred' : 'over-cap',
      packageId: String(row.package_id),
      dayKey,
      transferredToday: countTransferred(dayKey),
      reasonCode: row.reason_code === 'transferred' ? 'transferred' : 'daily-cap-reached'
    }
  }
  return {
    /**
     * 尝试转出。同一天已转满上限时只落 `over-cap` 记录（原因 `daily-cap-reached`），不排队。
     * 同一个运行重复调用返回第一次的结果，不新增行。
     */
    transfer(input: {
      package: NewsDeepReviewPackage
      now: string
      timeZone: string
    }): NewsDeepReviewTransferResult {
      const parsed = Date.parse(input.now)
      if (!Number.isFinite(parsed)) throw new Error('news-deep-review-invalid-now')
      const { package: pkg } = input
      const existing = rowOfRun(pkg.runId)
      if (existing !== undefined) return resultOfRow(existing)
      const dayKey = deepReviewDayKeyOf(input.now, input.timeZone)
      const transferredToday = countTransferred(dayKey)
      const packageId = `deep:${pkg.runId}`
      if (transferredToday >= NEWS_DEEP_REVIEW_DAILY_CAP) {
        db.prepare(`
          insert into news_deep_review_package
            (package_id, run_id, item_id, created_at, day_key, state, reason_code, reason_text, payload_json)
          values (?, ?, ?, ?, ?, 'over-cap', 'daily-cap-reached', ?, null)
        `).run(packageId, pkg.runId, pkg.itemId, pkg.createdAt, dayKey, pkg.reason ?? null)
        return { state: 'over-cap', packageId, dayKey, transferredToday, reasonCode: 'daily-cap-reached' }
      }
      db.prepare(`
        insert into news_deep_review_package
          (package_id, run_id, item_id, created_at, day_key, state, reason_code, reason_text, payload_json)
        values (?, ?, ?, ?, ?, 'transferred', 'transferred', ?, ?)
      `).run(packageId, pkg.runId, pkg.itemId, pkg.createdAt, dayKey, pkg.reason ?? null, JSON.stringify(pkg))
      return { state: 'transferred', packageId, dayKey, transferredToday: transferredToday + 1, reasonCode: 'transferred' }
    },
    /** 这次运行是不是转出过深评（殿行一行小字的数据来源）。 */
    isTransferred(runId: string): boolean {
      return rowOfRun(runId)?.state === 'transferred'
    },
    /** 这次运行落在哪一档；没有记录返回 undefined（不是「没转」，是「没有这一行」）。 */
    stateOfRun(runId: string): NewsDeepReviewTransferState | undefined {
      const state = rowOfRun(runId)?.state
      return state === 'transferred' || state === 'over-cap' ? state : undefined
    },
    /** 巳蛇线取包：只列已转出且还没被取走的行，最新在前。 */
    listPending(limit = 20): readonly NewsDeepReviewPending[] {
      const rows = db.prepare(`
        select package_id, payload_json from news_deep_review_package
        where state = 'transferred' and picked_at is null and payload_json is not null
        order by created_at desc limit ?
      `).all(limit) as Array<Record<string, unknown>>
      return rows.flatMap((row) => {
        if (typeof row.payload_json !== 'string') return []
        try {
          return [{ packageId: String(row.package_id), package: JSON.parse(row.payload_json) as NewsDeepReviewPackage }]
        } catch {
          return []
        }
      })
    },
    markPicked(packageId: string, pickedBy: string, at: string): void {
      db.prepare(`update news_deep_review_package set picked_at = ?, picked_by = ? where package_id = ? and state = 'transferred'`)
        .run(at, pickedBy, packageId)
    }
  }
}

export type NewsDeepReviewStore = ReturnType<typeof createNewsDeepReviewStore>

/**
 * 读口专用：打不开就当「不知道」（殿行不画那一行），不拖垮装配。
 * 写侧仍走 recorder 自己的打开失败告警——两处的失败语义不同，别合成一个。
 */
export function createNewsDeepReviewStoreOrUndefined(filePath: string): NewsDeepReviewStore | undefined {
  try {
    return createNewsDeepReviewStore(filePath)
  } catch {
    return undefined
  }
}
