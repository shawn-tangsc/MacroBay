import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'

import { openSqliteDatabase } from '@platform/storage/sqlite/openSqliteDatabase'

/**
 * 坏链接按 URL 退避（用户 2026-12-10 采集层本体第②件）。
 *
 * 为什么按 URL 而不是按条目：同一条坏链接会被多条新闻共用（转载、同一公告页），
 * 按条目退避时每条新闻都会再撞一次；按 URL 才是「这个地址坏了就别再撞」。
 *
 * 口径：
 * - 连续失败 ≥3 次 → 不再请求，记码 `url-backoff`；
 * - 成功一次就把该 URL 的计数清零（地址恢复了就当它没坏过）；
 * - 换 URL 自然重新计数（主键是 url）。
 *
 * 与 `news_document.body_attempts` 的分工：那个是「这条新闻补过几次」（两次就停），
 * 这个是「这个地址坏了几次」（三次就停）——两件事，别互相顶替。
 */
export const NEWS_BODY_URL_BACKOFF_FAILURES = 3

export type UrlFailureState = Readonly<{ url: string; consecutiveFailures: number; lastFailedAt?: string; lastCode?: string }>

export function createNewsBodyUrlFailuresStore(filePath: string) {
  if (filePath !== ':memory:') mkdirSync(dirname(filePath), { recursive: true })
  const db: DatabaseSync = openSqliteDatabase(filePath)
  db.exec('pragma journal_mode = wal;')
  db.exec(`
    create table if not exists news_body_url_failures (
      url text primary key,
      consecutive_failures integer not null default 0,
      last_failed_at text,
      last_code text
    );
  `)
  const countOf = (url: string): number => {
    const row = db.prepare('select consecutive_failures from news_body_url_failures where url = ?').get(url) as { consecutive_failures?: number } | undefined
    return Number(row?.consecutive_failures ?? 0)
  }
  return {
    /** 这个地址是否已经坏到不该再请求。 */
    shouldSkip(url: string): boolean {
      return countOf(url) >= NEWS_BODY_URL_BACKOFF_FAILURES
    },
    stateOf(url: string): UrlFailureState | undefined {
      const row = db.prepare('select * from news_body_url_failures where url = ?').get(url) as Record<string, unknown> | undefined
      if (row === undefined) return undefined
      return {
        url: String(row.url),
        consecutiveFailures: Number(row.consecutive_failures ?? 0),
        ...(row.last_failed_at == null ? {} : { lastFailedAt: String(row.last_failed_at) }),
        ...(row.last_code == null ? {} : { lastCode: String(row.last_code) })
      }
    },
    recordFailure(url: string, code: string, at: string): void {
      db.prepare(`
        insert into news_body_url_failures (url, consecutive_failures, last_failed_at, last_code)
        values (?, 1, ?, ?)
        on conflict(url) do update set
          consecutive_failures = news_body_url_failures.consecutive_failures + 1,
          last_failed_at = excluded.last_failed_at,
          last_code = excluded.last_code
      `).run(url, at, code)
    },
    /** 成功一次就清零：地址恢复了就当它没坏过（不删行，留最后时刻供排查）。 */
    recordSuccess(url: string): void {
      db.prepare(`
        insert into news_body_url_failures (url, consecutive_failures, last_failed_at, last_code)
        values (?, 0, null, null)
        on conflict(url) do update set consecutive_failures = 0, last_code = null
      `).run(url)
    }
  }
}

export type NewsBodyUrlFailuresStore = ReturnType<typeof createNewsBodyUrlFailuresStore>
