/**
 * 「按标题＋发布时间定位同一条新闻」的唯一实现（2026-12-14）。
 *
 * 为什么单独成文件：两个读口都要这条判据——新闻读口（`get_news_material` 无 id 取法）
 * 与发帖链第 ⓪ 步（`readJudgementOf` 拿不到 id 时按标题＋时间找判读）。
 * 各写一份必然走岔，所以 SQL 只在这里，`newsSentimentStore.findItemIdByTitle` 与
 * `readJudgementOf` 都调它（判据只能一处）。
 *
 * 规则（用户与 Chief 2026-12-13/14 定）：`title` / `title_zh` **完全相等**、
 * `published_at` 在 `publishedAt ± 60 秒`内，只认模型判定行；
 * 命中 0 条、或命中多条（同名不同条）都返回 `undefined`——**不挑一条、不回落最近一条**。
 */
import type { DatabaseSync } from 'node:sqlite'

export type TitleLookupInput = Readonly<{ title: string; publishedAt: string; toleranceMs?: number }>

export function findItemIdByTitleFrom(db: DatabaseSync, input: TitleLookupInput): string | undefined {
  const title = input.title.trim()
  const at = Date.parse(input.publishedAt)
  if (title === '' || !Number.isFinite(at)) return undefined
  const tolerance = Math.max(0, Math.floor(input.toleranceMs ?? 60_000))
  const from = new Date(at - tolerance).toISOString()
  const to = new Date(at + tolerance).toISOString()
  const rows = db
    .prepare(`
      select item_id from news_sentiment
      where engine = 'model'
        and (title = ? or title_zh = ?)
        and published_at >= ? and published_at <= ?
      group by item_id
      limit 2
    `)
    .all(title, title, from, to) as Array<{ item_id?: unknown }>
  if (rows.length !== 1) return undefined
  const itemId = rows[0]?.item_id
  return typeof itemId === 'string' && itemId !== '' ? itemId : undefined
}
