/**
 * 发帖线取新闻事实的读口逻辑（§11.4.4）：标题找 id、细判读素材、评分判定兜底。
 *
 * 实现归 intelligence（新闻库与素材表是它的域）；we-media 只认自己的端口形状，由 we-media 自己的
 * `entry/registerPostCapabilityWiring.ts` 在装配期把本对象登记进去，能力包不 import 产品（避免成环）。
 */
import type { DatabaseSync } from 'node:sqlite'

import type { NewsMaterialSource } from '../contracts/newsMaterialFields'
import type { NewsMaterialStoredRow, NewsMaterials } from '../store/newsMaterialStore'
import { readNewsMaterialsOf } from '../store/newsMaterialStore'
import { findItemIdByTitleFrom } from './newsSentimentTitleLookup'

/** 发帖线取新闻事实的读口形状（与 we-media `PostNewsReadPort` 结构一致；能力包不 import we-media，避免成环）。 */
export type NewsPostReadPort = Readonly<{
  findItemIdByTitle: (
    database: DatabaseSync,
    input: Readonly<{ title: string; publishedAt: string; toleranceMs?: number }>
  ) => string | undefined
  materialsOf: (database: DatabaseSync, itemId: string) => NewsMaterials | undefined
  fallbackJudgementOf: (database: DatabaseSync, itemId: string) => string | undefined
}>

/** 只读取一口 `news_material`：SQL 与 `createNewsMaterialStore().listByItem` 同形。 */
const listByItemOf = (database: DatabaseSync, itemId: string): readonly NewsMaterialStoredRow[] => {
  const rows = database.prepare(`
    select item_id, field, source, ordinal, text_value, num_value, bool_value, unit, at
      from news_material where item_id = ? order by field asc, ordinal asc, at asc, rowid asc
  `).all(itemId) as Array<Record<string, unknown>>
  return rows.map((row) => ({
    itemId: String(row.item_id),
    field: String(row.field),
    source: String(row.source) as NewsMaterialSource,
    ordinal: Number(row.ordinal),
    ...(row.text_value == null ? {} : { textValue: String(row.text_value) }),
    ...(row.num_value == null ? {} : { numValue: Number(row.num_value) }),
    ...(row.bool_value == null ? {} : { boolValue: Number(row.bool_value) === 1 }),
    ...(row.unit == null ? {} : { unit: String(row.unit) }),
    at: String(row.at)
  }))
}

/**
 * 评分判定兜底（2026-12-13 用户）：细判读没生成时，用 `news_sentiment` 的评分字段顶上，
 * **必须写明「细判读未生成，用的是评分判定」**——不许写成「申猴没判」。
 */
export function fallbackJudgementOf(database: DatabaseSync, itemId: string): string | undefined {
  const row = database.prepare('select * from news_sentiment where item_id = ? limit 1').get(itemId) as Record<string, unknown> | undefined
  if (row === undefined) return undefined
  const value = (name: string): string => {
    const raw = row[name]
    return typeof raw === 'string' ? raw.trim() : ''
  }
  const polarity = value('polarity')
  const direction = polarity === 'bullish' ? '偏多' : polarity === 'bearish' ? '偏空' : polarity === 'neutral' ? '中性' : polarity
  const lines = [
    '细判读未生成，用的是评分判定（这条判过，只是细判读还没写库）',
    ...(direction === '' ? [] : [`方向：${direction}`]),
    ...(value('confidence') === '' ? [] : [`置信度：${value('confidence')}`]),
    ...(value('reason_text') === '' ? [] : [`判定理由：${value('reason_text')}`]),
    ...(value('why') === '' ? [] : [`理由：${value('why')}`]),
    ...(value('fact_text') === '' ? [] : [`事实句：${value('fact_text')}`]),
    ...(value('evidence_quote') === '' ? [] : [`原文引句：${value('evidence_quote')}`])
  ]
  return lines.length <= 1 ? undefined : lines.join('\n')
}

export const postNewsReadPort: NewsPostReadPort = Object.freeze({
  findItemIdByTitle: (database, input) => findItemIdByTitleFrom(database, input),
  materialsOf: (database, itemId): NewsMaterials | undefined =>
    readNewsMaterialsOf({ listByItem: (id) => listByItemOf(database, id) }, itemId),
  fallbackJudgementOf
})
