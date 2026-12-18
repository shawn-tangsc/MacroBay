/**
 * 发帖线取新闻事实的**产品侧适配**（2026-12-18 W2b）。
 *
 * 能力包 `we-media` 不直读新闻表、也不 import 产品新闻模块；它只认端口 `PostNewsReadPort`。
 * 这里把产品现有读口接上去：按标题找 id（`findItemIdByTitleFrom`）、细判读素材
 * （`readNewsMaterialsOf` + 同一段 `news_material` SQL）、以及细判读没生成时的评分判定兜底。
 *
 * 到期：G11-5 `intelligence` 建包后，这两个函数改指 `@capabilities/intelligence` 的公开入口，
 * 端口形状不变（架构师 §11.4.4 的断言：we-media 里对 `news-sentiment` 的 import 0 命中）。
 */
import type { DatabaseSync } from 'node:sqlite'

import type { NewsMaterialSource } from '../../../contracts/newsMaterialFields'
import { allAgentRoles } from '../../../contracts/agentRoles'
import { newsInterpretationTemplateText } from '../../../contracts/newsInterpretationTemplateText'
import {
  registerPostAgentDirectory,
  registerPostKickoffCopy,
  registerPostNewsReadPort,
  type PostNewsMaterialView,
  type PostNewsReadPort
} from '@capabilities/we-media'
import { readNewsMaterialsOf, type NewsMaterialStoredRow } from '../store/newsMaterialStore'
import { findItemIdByTitleFrom } from '../news-sentiment/newsSentimentTitleLookup'

/** 只读取一口 `news_material`：SQL 与 `createNewsMaterialStore().listByItem` 同形。 */
const listByItemOf = (database: DatabaseSync, itemId: string): readonly NewsMaterialStoredRow[] => {
  const rows = database.prepare(`
    select item_id, field, source, ordinal, text_value, num_value, bool_value, unit, at
      from news_material where item_id = ? order by field asc, ordinal asc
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
function fallbackJudgementOf(database: DatabaseSync, itemId: string): string | undefined {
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

export const postNewsReadPort: PostNewsReadPort = Object.freeze({
  findItemIdByTitle: (database, input) => findItemIdByTitleFrom(database, input),
  materialsOf: (database, itemId): PostNewsMaterialView | undefined =>
    readNewsMaterialsOf({ listByItem: (id) => listByItemOf(database, id) }, itemId),
  fallbackJudgementOf
})

/**
 * 装配期一次登记：角色显示名（从产品角色表投影）+ 新闻读口。
 *
 * 生产由 `wireAskBotWorkflows` 调用；产品侧用例直接建 runner 时也调它，
 * 免得每个用例各抄一份角色名字（抄了就会与角色表漂）。
 */
export function registerPostCapabilityWiring(): void {
  registerPostAgentDirectory(allAgentRoles.map((role) => ({
    agentId: role.agentId,
    title: role.title,
    en: role.en,
    zh: role.zh,
    emoji: role.emoji
  })))
  registerPostNewsReadPort(postNewsReadPort)
  registerPostKickoffCopy({
    receivedLine: newsInterpretationTemplateText.receivedLine['zh-CN'],
    sectionTitles: newsInterpretationTemplateText.sectionTitles['zh-CN']
  })
}
