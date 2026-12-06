import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'

import { openSqliteDatabase } from '@platform/storage/sqlite/openSqliteDatabase'

import { squareHotTopicsPolicy, type SquareHotTopicsCapture, type SquareHotTopicRow } from '../../../contracts/squareHotTopics'

/**
 * 热门话题的落库（用户 2026-12-06 定，30 分钟一次）。
 *
 * **单独一个文件**：舆情库按版本原地迁移，为一张只在看、只保留最近一次抓取的表去 bump 它，
 * 等于让读者历史的迁移风险换一张榜单。与推送账本、自动分析基线同一个理由、同一种做法。
 *
 * 两条口径写在这里，不留给调用方记：
 * 1. **失败不写库**：抓不到就不调 `replaceCapture`，上一版原样留着——`readLatest` 会带
 *    `capturedAt` 与 `stale`，界面必须说「上一次成功 · 几点」，不许把旧表当新表用；
 * 2. **沿用有上限**：超过 `staleAfterMs`（三个抓取周期）就是过期，调用方据此报「这一次抓不到」，
 *    而不是继续展示两小时前的榜单。
 */
export const squareHotTopicsStoragePolicy = Object.freeze({
  fileName: 'intelligence-square-hot-topics.sqlite'
})

export type SquareHotTopicsLatest = Readonly<{
  capture: SquareHotTopicsCapture
  /** 距 `now` 已超过 `staleAfterMs`：界面必须按「过期」说话，不能当最新。 */
  stale: boolean
}>

export function createSquareHotTopicsStore(filePath: string) {
  if (filePath !== ':memory:') mkdirSync(dirname(filePath), { recursive: true })
  const db: DatabaseSync = openSqliteDatabase(filePath)
  db.exec(`
    create table if not exists square_hot_topic (
      captured_at text not null,
      rank integer not null,
      topic_tag text not null,
      topic_url text not null,
      coin_symbol text,
      coin_change text,
      discussing_count integer,
      source_page text not null,
      primary key (captured_at, rank)
    );
  `)

  return {
    /**
     * 用新的一次抓取替换旧的那一次。整表只留最近一份：榜单是「现在怎么样」，不是历史序列。
     * 在一个事务里删旧插新——中途失败不会留下「一半旧一半新」的榜单。
     */
    replaceCapture(capture: SquareHotTopicsCapture): void {
      const insert = db.prepare(`
        insert into square_hot_topic (
          captured_at, rank, topic_tag, topic_url, coin_symbol, coin_change, discussing_count, source_page
        ) values (?, ?, ?, ?, ?, ?, ?, ?)
      `)
      db.exec('begin immediate')
      try {
        db.exec('delete from square_hot_topic;')
        for (const row of capture.items) {
          insert.run(
            capture.capturedAt,
            row.rank,
            row.topicTag,
            row.topicUrl,
            row.coinSymbol ?? null,
            row.coinChange ?? null,
            row.discussingCount ?? null,
            capture.sourcePage
          )
        }
        db.exec('commit')
      } catch (error) {
        db.exec('rollback')
        throw error
      }
    },

    /**
     * 最近一次**成功**抓取。从没抓到过是 `undefined`（不是空列表：那是「没有这个话题」）。
     * `now` 由调用方给，陈旧判断只用它，不读机器时间——测试与 `--mi-clock-z` 都看得见。
     */
    readLatest(now: string): SquareHotTopicsLatest | undefined {
      const latest = db.prepare('select max(captured_at) as captured_at from square_hot_topic').get() as
        | { captured_at?: unknown }
        | undefined
      const capturedAt = typeof latest?.captured_at === 'string' ? latest.captured_at : undefined
      if (capturedAt === undefined) return undefined
      const rows = db.prepare(`
        select rank, topic_tag, topic_url, coin_symbol, coin_change, discussing_count, source_page
        from square_hot_topic where captured_at = ? order by rank asc
      `).all(capturedAt) as Array<Record<string, unknown>>
      const items: SquareHotTopicRow[] = rows.map((row) => ({
        rank: Number(row.rank),
        topicTag: String(row.topic_tag),
        topicUrl: String(row.topic_url),
        ...(row.coin_symbol == null ? {} : { coinSymbol: String(row.coin_symbol) }),
        ...(row.coin_change == null ? {} : { coinChange: String(row.coin_change) }),
        ...(row.discussing_count == null ? {} : { discussingCount: Number(row.discussing_count) })
      }))
      return {
        capture: { items, capturedAt, sourcePage: String(rows[0]?.source_page ?? '') },
        stale: isStale(capturedAt, now)
      }
    }
  }
}

/**
 * 读侧该怎么说（Chief 2026-12-06 的验收边界）：
 * - 90 分钟内：给榜单，并带 `capturedAt`（界面写「上一次成功 · HH:mm」）；
 * - 超过 90 分钟（三个周期）：**改错误态、不显示榜单数字**——旧榜当新榜用就是假话。
 *
 * 放在这里而不是界面：这是「能不能用」的判据，界面只负责把三种状态画出来。
 */
export type SquareHotTopicsDisplay =
  | Readonly<{ state: 'ok'; capturedAt: string; items: readonly SquareHotTopicRow[] }>
  | Readonly<{ state: 'expired'; capturedAt: string }>
  | Readonly<{ state: 'not-captured' }>

export function resolveSquareHotTopicsDisplay(latest: SquareHotTopicsLatest | undefined): SquareHotTopicsDisplay {
  if (latest === undefined) return { state: 'not-captured' }
  if (latest.stale) return { state: 'expired', capturedAt: latest.capture.capturedAt }
  return { state: 'ok', capturedAt: latest.capture.capturedAt, items: latest.capture.items }
}

function isStale(capturedAt: string, now: string): boolean {
  const captured = Date.parse(capturedAt)
  const current = Date.parse(now)
  // 读不出来的时刻不猜：宁可报过期，也不把一份来历不明的榜单当最新。
  if (!Number.isFinite(captured) || !Number.isFinite(current)) return true
  return current - captured > squareHotTopicsPolicy.staleAfterMs
}
