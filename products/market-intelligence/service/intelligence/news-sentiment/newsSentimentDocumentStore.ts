import type { DatabaseSync } from 'node:sqlite'

/**
 * 保留期清理用到的「按键分批删」。
 *
 * 从 `newsSentimentStore.ts` 拆出来的原因：那个文件贴着 500 行门禁（2026-11-28、12-11 两次被
 * 同一个原因卡住）。这里只放一件与表结构无关、而只与 SQLite 能力有关的事——
 * **`delete … limit` 需要构建开关，这个运行时不能保证**，所以要自己挑键再按 rowid 删。
 */
export function deleteBefore(
  db: DatabaseSync,
  table: 'news_document' | 'news_sentiment',
  column: 'fetched_at' | 'scored_at',
  cutoff: string,
  limit: number
): number {
  if (limit <= 0) return 0
  const keys = db
    .prepare(`select rowid as row_id from ${table} where ${column} < ? limit ?`)
    .all(cutoff, limit) as Array<{ row_id: number }>
  if (keys.length === 0) return 0
  const remove = db.prepare(`delete from ${table} where rowid = ?`)
  // 一个事务里删完：中途崩掉留下的是「整批没删」，不是删了一半的窗口。
  db.exec('begin')
  try {
    for (const key of keys) remove.run(key.row_id)
    db.exec('commit')
  } catch (error) {
    db.exec('rollback')
    throw error
  }
  return keys.length
}
