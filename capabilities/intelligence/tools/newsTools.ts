import type { CapabilityToolDeclaration } from '@platform/capability-registry/types'

import type { NewsMaterials } from '../store/newsMaterialStore'
import type { NewsMaterialReadResult } from '../store/newsMaterialReadAccess'
import type { NewsSentimentQuery } from '../schema/newsSentiment'
import type { NewsSentimentView, NewsSentimentItemDetail } from '../contracts/newsSentimentUiContracts'

const newsSentimentWindowSchema = {
  type: 'string',
  enum: ['1h', '4h', '24h', '7d', 'all']
} as const

const newsSentimentInputSchema = {
  type: 'object',
  required: ['asOf', 'window'],
  additionalProperties: false,
  properties: {
    asOf: { type: 'string', format: 'date-time' },
    window: newsSentimentWindowSchema,
    scope: { type: 'string', enum: ['market', 'BTC', 'ETH'] },
    direction: { type: 'string', enum: ['all', 'bullish', 'bearish', 'neutral', 'mixed'] },
    sourceId: { type: 'string' },
    limit: { type: 'integer', minimum: 1, maximum: 100 }
  }
} as const

const newsSentimentOutputSchema = {
  type: 'object',
  required: ['state', 'asOf', 'window', 'items', 'caveats'],
  properties: {
    state: { type: 'string', enum: ['available', 'empty', 'unavailable'] },
    asOf: { type: 'string' },
    generatedAt: { type: 'string' },
    window: newsSentimentWindowSchema,
    summary: { type: 'object' },
    items: { type: 'array', items: { type: 'object' } },
    availableSources: { type: 'array', items: { type: 'object' } },
    caveats: { type: 'array', items: { type: 'string' } }
  }
} as const

const newsSentimentItemInputSchema = {
  type: 'object',
  required: ['itemId', 'asOf'],
  additionalProperties: false,
  properties: {
    itemId: { type: 'string' },
    asOf: { type: 'string', format: 'date-time' }
  }
} as const

const newsSentimentItemOutputSchema = {
  type: 'object',
  required: ['state'],
  properties: {
    state: { type: 'string', enum: ['available', 'unavailable'] },
    itemId: { type: 'string' },
    item: { type: 'object' }
  }
} as const

const newsMaterialInputSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    itemId: { type: 'string' },
    title: { type: 'string' },
    publishedAt: { type: 'string', format: 'date-time' }
  }
} as const

const newsMaterialOutputSchema = {
  type: 'object',
  required: ['state'],
  properties: {
    state: { type: 'string', enum: ['available', 'unavailable'] },
    itemId: { type: 'string' },
    judgedAt: { type: 'string' },
    material: {
      type: 'object',
      properties: {
        eventKind: { type: 'string' },
        confirmation: { type: 'string', enum: ['official', 'multi-source', 'rumor'] },
        entities: { type: 'array', items: { type: 'string' } },
        magnitude: { type: 'number' },
        systemic: { type: 'boolean' },
        sensitivity: { type: 'string', enum: ['high', 'medium', 'low'] },
        audience: { type: 'string' },
        worthDeepRead: { type: 'boolean' },
        deepReadReason: { type: 'string' },
        interpretation: { type: 'string' },
        markets: { type: 'array', items: { type: 'string' } },
        transmission: { type: 'string' },
        readings: { type: 'object' },
        invalidation: { type: 'string' },
        economicImpact: { type: 'string' },
        transferToDeepReview: { type: 'boolean' },
        transferReason: { type: 'string' }
      }
    },
    reason: {
      type: 'string',
      enum: ['material-not-found', 'material-unreadable', 'item-not-found', 'news-store-unreadable', 'input-required']
    },
    failedFields: { type: 'array', items: { type: 'object' } },
    message: { type: 'string' }
  }
} as const

export const queryNewsSentimentTool: CapabilityToolDeclaration = Object.freeze({
  description:
    '读取面板「重点舆情」同一份数据：按时间窗口聚合的新闻/公告条目、多空判定、强度、置信度、来源与情绪汇总。限制：这是读时聚合，不触发打分或翻译；窗口内没有条目时 state=empty 并带 news-empty-window，不要当成「没有新闻」；条目正文常只有标题（caveat body-limited），引用时必须带来源与发布时间；不返回原始网页、请求头或凭据。',
  title: { 'zh-CN': '重点舆情', 'en-US': 'Key news sentiment' },
  inputSchema: newsSentimentInputSchema,
  outputSchema: newsSentimentOutputSchema,
  schemaVersion: 1,
  readOnly: true,
  requiresTemporalBoundary: true,
  requiresApproval: 'never',
  timeoutMs: 10_000,
  maxOutputBytes: 64 * 1024,
  handlerKey: 'query-news-sentiment'
})

export const newsSentimentItemTool: CapabilityToolDeclaration = Object.freeze({
  description:
    '读取单条舆情的详情。返回字段：`state`、`itemId`（原样带回请求里那个），以及 `item` 里的标题、来源、发布时间、多空判定与正文摘录（可能来自翻译）。'
    + '取不到时的状态词：只有 `state=available` 与 `state=unavailable` 两种，**没有 reason 码**——'
    + '`unavailable` 同时覆盖「这条查不到」与「这个读口没接线」，两件事在返回里分不出来，所以只能按「读不到」说，'
    + '**不许写成「没有这条新闻」**，也不许自行编造内容。'
    + '无 id 怎么办：`itemId` 必填，且必须来自 `query_news_sentiment` 的返回（工具不按标题代查、不做模糊匹配）；缺它时工具会拒绝或回 `unavailable`。'
    + '限制：正文摘录受长度限制，缺失时说明只有标题。',
  title: { 'zh-CN': '舆情条目详情', 'en-US': 'News sentiment item' },
  inputSchema: newsSentimentItemInputSchema,
  outputSchema: newsSentimentItemOutputSchema,
  schemaVersion: 1,
  readOnly: true,
  requiresTemporalBoundary: true,
  requiresApproval: 'never',
  timeoutMs: 10_000,
  maxOutputBytes: 64 * 1024,
  handlerKey: 'get-news-sentiment-item'
})

export const newsMaterialTool: CapabilityToolDeclaration = Object.freeze({
  description:
    '读取某条新闻**判读出来的结构化素材**（一行一个字段）。'
    + '返回字段：`state`、`itemId`、`judgedAt`（这批字段最近一次写入的判读时间），以及 `material` 里的一项一字段——'
    + '`eventKind` 事件类、`confirmation` 确认状态（official/multi-source/rumor；缺席＝未判）、`entities` 涉及实体、`magnitude` 量级、`systemic` 系统性、`sensitivity` 市场敏感度（high/medium/low）、'
    + '`audience` 谁最关心、`worthDeepRead` 值不值得深读与 `deepReadReason` 理由、`interpretation` 这条新闻是什么、'
    + '`markets` 影响哪个市场、`transmission` 传导、`readings` 读数核对、`invalidation` 什么情况下会变、'
    + '`economicImpact` 经济影响、`transferToDeepReview` 要不要转深评与 `transferReason` 理由；另带 `failedFields` 字段级缺失与 `message`。'
    + '不含 runId / eventGroupId / storyKey / 版本号。'
    + '取不到时的状态词：只有 `state=available` 与 `state=unavailable` 两种，`unavailable` 必须带 `reason`，五值原样——'
    + '`material-not-found`「没有这条素材」（库正常、这条没有素材行）、'
    + '`material-unreadable`「读不到素材库：<原因>」（库打不开或读时抛错）、'
    + '`item-not-found`「找不到这条素材」（无 id 取法没定位到同一条）、'
    + '`news-store-unreadable`「读不到新闻库：<原因>」（无 id 取法连新闻库都读不到）、'
    + '`input-required`「请给出 itemId，或标题加发布时间」。'
    + '「没有」与「读不到」是两态，不许互相改写、不许印成一句通用失败。'
    + '无 id 怎么办：`itemId` 优先；没有 `itemId` 时必须**同时**给 `title` + `publishedAt`——'
    + '标题（原题或中文译文）**完全相等**、发布时间在 **±60 秒**内定位同一条；命中 0 条或命中多条（同名不同条）都回 '
    + '`unavailable` + `item-not-found`，**绝不挑一条、绝不回落「最近一条」**；只给标题或只给时间回 `input-required`。'
    + '限制：不返回空对象、不猜、不触发打分或翻译；只读。',
  title: { 'zh-CN': '新闻判读素材', 'en-US': 'News judgement material' },
  inputSchema: newsMaterialInputSchema,
  outputSchema: newsMaterialOutputSchema,
  schemaVersion: 1,
  readOnly: true,
  requiresTemporalBoundary: false,
  requiresApproval: 'never',
  timeoutMs: 10_000,
  maxOutputBytes: 64 * 1024,
  handlerKey: 'get-news-material'
})

export type NewsSentimentQueryPort = Readonly<{
  query: (input: NewsSentimentQuery) => Promise<NewsSentimentView>
  getItem: (input: { itemId: string; asOf: string }) => Promise<NewsSentimentItemDetail | undefined>
}>

let boundNewsQueryPort: (() => NewsSentimentQueryPort | undefined) | undefined
let boundNewsMaterialsReader: ((itemId: string) => NewsMaterialReadResult | Promise<NewsMaterialReadResult>) | undefined
let boundItemResolver: ((input: { title: string; publishedAt: string }) => { itemId?: string; reason?: string } | Promise<{ itemId?: string; reason?: string }>) | undefined

export function setNewsSentimentQueryPort(port: (() => NewsSentimentQueryPort | undefined) | undefined): void {
  boundNewsQueryPort = port
}

export function setNewsMaterialsToolReader(
  reader: ((itemId: string) => NewsMaterialReadResult | Promise<NewsMaterialReadResult>) | undefined
): void {
  boundNewsMaterialsReader = reader
}

export function setNewsMaterialItemResolver(
  resolver: ((input: { title: string; publishedAt: string }) => { itemId?: string; reason?: string } | Promise<{ itemId?: string; reason?: string }>) | undefined
): void {
  boundItemResolver = resolver
}

export async function handleQueryNewsSentiment(input: unknown): Promise<unknown> {
  const parsed = (input ?? {}) as { asOf?: string; window?: string }
  const query = boundNewsQueryPort?.()
  if (query === undefined) {
    return {
      state: 'unavailable',
      asOf: parsed.asOf,
      window: parsed.window,
      items: [],
      caveats: ['news-sentiment-unavailable']
    }
  }
  return query.query(parsed as NewsSentimentQuery)
}

export async function handleGetNewsSentimentItem(input: unknown): Promise<unknown> {
  const { itemId, asOf } = (input ?? {}) as { itemId: string; asOf: string }
  const query = boundNewsQueryPort?.()
  if (query === undefined) return { state: 'unavailable', itemId }
  const item = await query.getItem({ itemId, asOf })
  return item ? { state: 'available', item } : { state: 'unavailable', itemId }
}

const textOf = (materials: NewsMaterials, field: string): string | undefined => {
  const value = materials.text[field]
  return value === undefined || value.trim() === '' ? undefined : value
}
const listOf = (materials: NewsMaterials, field: string): readonly string[] | undefined => {
  const value = materials.lists[field]
  return value === undefined || value.length === 0 ? undefined : value
}

export async function handleGetNewsMaterial(input: unknown): Promise<unknown> {
  const { itemId, title, publishedAt } = (input ?? {}) as { itemId?: string; title?: string; publishedAt?: string }
  let resolvedId = typeof itemId === 'string' ? itemId.trim() : ''
  if (resolvedId === '') {
    const titleText = typeof title === 'string' ? title.trim() : ''
    const publishedText = typeof publishedAt === 'string' ? publishedAt.trim() : ''
    if (titleText === '' || publishedText === '') {
      return { state: 'unavailable', reason: 'input-required', message: '请给出 itemId，或标题加发布时间' }
    }
    const resolver = boundItemResolver
    const resolved = resolver === undefined ? { reason: '新闻库未接线' } : await resolver({ title: titleText, publishedAt: publishedText })
    if (resolved.itemId === undefined) {
      if (resolved.reason !== undefined) {
        return { state: 'unavailable', reason: 'news-store-unreadable', message: `读不到新闻库：${resolved.reason}` }
      }
      return { state: 'unavailable', reason: 'item-not-found', message: '找不到这条素材' }
    }
    resolvedId = resolved.itemId
  }
  const reader = boundNewsMaterialsReader
  if (reader === undefined) {
    return { state: 'unavailable', itemId: resolvedId, reason: 'material-unreadable', message: '读不到素材库：读口未接线' }
  }
  const read = await reader(resolvedId)
  if (read.kind === 'unreadable') {
    return { state: 'unavailable', itemId: resolvedId, reason: 'material-unreadable', message: `读不到素材库：${read.reason}` }
  }
  if (read.kind === 'empty') {
    return { state: 'unavailable', itemId: resolvedId, reason: 'material-not-found', message: '没有这条素材' }
  }
  const materials = read.materials
  const readings = {
    ...(textOf(materials, 'reading_verdict') === undefined ? {} : { verdict: textOf(materials, 'reading_verdict') }),
    ...(materials.booleans.reading_contradiction === undefined ? {} : { contradiction: materials.booleans.reading_contradiction })
  }
  const material = {
    ...(textOf(materials, 'event_kind') === undefined ? {} : { eventKind: textOf(materials, 'event_kind') }),
    ...(textOf(materials, 'confirmation') === undefined ? {} : { confirmation: textOf(materials, 'confirmation') }),
    ...(listOf(materials, 'entity') === undefined ? {} : { entities: listOf(materials, 'entity') }),
    ...(materials.numbers.magnitude === undefined ? {} : { magnitude: materials.numbers.magnitude }),
    ...(materials.booleans.systemic === undefined ? {} : { systemic: materials.booleans.systemic }),
    ...(materials.sensitivity === undefined ? {} : { sensitivity: materials.sensitivity }),
    ...(textOf(materials, 'audience') === undefined ? {} : { audience: textOf(materials, 'audience') }),
    ...(materials.booleans.deep_read === undefined ? {} : { worthDeepRead: materials.booleans.deep_read }),
    ...(textOf(materials, 'deep_read_reason') === undefined ? {} : { deepReadReason: textOf(materials, 'deep_read_reason') }),
    ...(textOf(materials, 'interpretation_fact') === undefined ? {} : { interpretation: textOf(materials, 'interpretation_fact') }),
    ...(listOf(materials, 'market') === undefined ? {} : { markets: listOf(materials, 'market') }),
    ...(textOf(materials, 'transmission') === undefined ? {} : { transmission: textOf(materials, 'transmission') }),
    ...(Object.keys(readings).length === 0 ? {} : { readings }),
    ...(textOf(materials, 'invalidation') === undefined ? {} : { invalidation: textOf(materials, 'invalidation') }),
    ...(textOf(materials, 'economic_impact') === undefined ? {} : { economicImpact: textOf(materials, 'economic_impact') }),
    ...(materials.booleans.deep_review_transfer === undefined ? {} : { transferToDeepReview: materials.booleans.deep_review_transfer }),
    ...(textOf(materials, 'deep_review_reason') === undefined ? {} : { transferReason: textOf(materials, 'deep_review_reason') })
  }
  return {
    state: 'available',
    itemId: resolvedId,
    ...(materials.judgedAt === undefined ? {} : { judgedAt: materials.judgedAt }),
    material,
    ...(materials.failed.length === 0 ? {} : { failedFields: materials.failed })
  }
}
