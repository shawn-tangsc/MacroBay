/**
 * 原文/素材包（§9.36.2）：一单只取一次原文/读数，苍鳞在「素材单」一棒交齐，墨鳞/巳蛇只读复用。
 *
 * 形状 additive：工作记录 `payload.sourcePack` 与「素材单」的 `fields.sourcePack` 共用这一处归一。
 * 只校验结构与闭集，不判内容、不截断原文；缺的键保留 null，不拿别的东西凑。
 */
import { createHash } from 'node:crypto'

export const POST_SOURCE_PACK_VERSION = 1 as const

export const POST_SOURCE_PACK_KINDS = [
  'article', 'link', 'reading', 'hot-topic', 'blogger-post'
] as const
export type PostSourcePackKind = typeof POST_SOURCE_PACK_KINDS[number]

export const POST_SOURCE_PACK_STATUSES = [
  'ok', 'unavailable', 'stale', 'failed', 'expired'
] as const
export type PostSourcePackStatus = typeof POST_SOURCE_PACK_STATUSES[number]

/** 固定原因码（不写人话原因）。`invalid-shape` / `unknown` 是结构兜底，不冒充具体抓取原因。 */
export const POST_SOURCE_PACK_REASONS = [
  'fetch-failed', 'timeout', 'blocked', 'no-original', 'not-found', 'validity-window-passed',
  'invalid-shape', 'unknown'
] as const
export type PostSourcePackReason = typeof POST_SOURCE_PACK_REASONS[number]

export type PostSourcePackItem = Readonly<{
  ref: string
  kind: PostSourcePackKind
  title: string | null
  url: string | null
  publishedAt: string | null
  fetchedAt: string | null
  expiresAt: string | null
  status: PostSourcePackStatus
  reason: PostSourcePackReason | null
  content: string | null
  data: Readonly<Record<string, unknown>> | null
}>

export type PostSourcePack = Readonly<{
  version: typeof POST_SOURCE_PACK_VERSION
  items: readonly PostSourcePackItem[]
}>

const kindSet = new Set<string>(POST_SOURCE_PACK_KINDS)
const statusSet = new Set<string>(POST_SOURCE_PACK_STATUSES)
const reasonSet = new Set<string>(POST_SOURCE_PACK_REASONS)

function recordOf(raw: unknown): Record<string, unknown> | undefined {
  return raw !== null && typeof raw === 'object' && !Array.isArray(raw)
    ? raw as Record<string, unknown>
    : undefined
}

function textOf(raw: unknown): string | null {
  return typeof raw === 'string' && raw.trim() !== '' ? raw : null
}

/** 原文不截断；非字符串/空串记 null（不编）。 */
function contentOf(raw: unknown): string | null {
  return typeof raw === 'string' && raw.trim() !== '' ? raw : null
}

function dataOf(raw: unknown): Readonly<Record<string, unknown>> | null {
  const record = recordOf(raw)
  return record === undefined ? null : Object.freeze({ ...record })
}

function itemOf(raw: unknown): PostSourcePackItem | null {
  const source = recordOf(raw)
  if (source === undefined) return null
  const ref = textOf(source.ref)
  if (ref === null) return null
  const kindRaw = typeof source.kind === 'string' ? source.kind : ''
  if (!kindSet.has(kindRaw)) return null
  const kind = kindRaw as PostSourcePackKind
  const statusRaw = typeof source.status === 'string' ? source.status : ''
  const status: PostSourcePackStatus = statusSet.has(statusRaw) ? statusRaw as PostSourcePackStatus : 'failed'
  const reasonRaw = typeof source.reason === 'string' ? source.reason : ''
  const reason: PostSourcePackReason | null = status === 'ok'
    ? null
    : reasonSet.has(reasonRaw)
      ? reasonRaw as PostSourcePackReason
      : 'unknown'
  return Object.freeze({
    ref,
    kind,
    title: textOf(source.title),
    url: textOf(source.url),
    publishedAt: textOf(source.publishedAt),
    fetchedAt: textOf(source.fetchedAt),
    expiresAt: textOf(source.expiresAt),
    status,
    reason,
    content: contentOf(source.content),
    data: dataOf(source.data)
  })
}

/** 结构归一：只留闭集键、缺的写 null、原文不截断；完全不是包形状返回 null。 */
export function normalizeSourcePack(raw: unknown): PostSourcePack | null {
  const source = recordOf(raw)
  if (source === undefined) return null
  if (!Array.isArray(source.items)) return null
  const items: PostSourcePackItem[] = []
  for (const entry of source.items) {
    const item = itemOf(entry)
    if (item !== null) items.push(item)
  }
  return Object.freeze({ version: POST_SOURCE_PACK_VERSION, items: Object.freeze(items) })
}

type StepLike = Readonly<{
  name?: string
  fields?: Readonly<Record<string, unknown>>
}>

/** 当前「素材单」步的 sourcePack；没有/G 旧单返回 undefined（调用方回退旧路径，不回写）。 */
export function sourcePackOfSteps(steps: readonly StepLike[]): PostSourcePack | undefined {
  for (let index = steps.length - 1; index >= 0; index -= 1) {
    const step = steps[index]
    if (step?.name !== '素材单') continue
    const pack = normalizeSourcePack(step.fields?.sourcePack)
    if (pack !== null) return pack
  }
  return undefined
}

/** 从已落库的 payload 读包（旧记录没有就是 undefined，不迁移）。 */
export function sourcePackOfPayload(payload: Readonly<Record<string, unknown>>): PostSourcePack | undefined {
  const pack = normalizeSourcePack(payload.sourcePack)
  return pack === null ? undefined : pack
}

/**
 * 交接块（§9.36.2）：`ok` 给原文/读数全文（不截断）；其它只给 ref/status/reason，不给正文。
 * 返回纯文本，供 submit_delivery 回执或按棒交接原样带走。
 */
export function sourcePackHandoffTextOf(pack: PostSourcePack, options: Readonly<{ nowMs?: number }> = {}): string {
  const lines: string[] = [`本单原文/素材包（sourcePack v${String(pack.version)}，${String(pack.items.length)} 项；本单只取这一次）`]
  for (const item of pack.items) {
    const expiresMs = item.expiresAt === null ? Number.NaN : Date.parse(item.expiresAt)
    const staleAtRead = item.status === 'ok' && options.nowMs !== undefined && Number.isFinite(expiresMs) && expiresMs <= options.nowMs
    const status: PostSourcePackStatus = staleAtRead ? 'stale' : item.status
    const reason: PostSourcePackReason | null = staleAtRead ? 'validity-window-passed' : item.reason
    lines.push(`- ref=${item.ref}｜${item.kind}｜status=${status}${reason === null ? '' : `｜reason=${reason}`}${item.title === null ? '' : `｜title=${item.title}`}${item.url === null ? '' : `｜url=${item.url}`}${item.publishedAt === null ? '' : `｜publishedAt=${item.publishedAt}`}${item.fetchedAt === null ? '' : `｜fetchedAt=${item.fetchedAt}`}${item.expiresAt === null ? '' : `｜expiresAt=${item.expiresAt}`}`)
    if (status !== 'ok') continue
    if (item.content !== null) {
      lines.push(`原文（全文，不截断）：\n${item.content}`)
    }
    if (item.data !== null) {
      lines.push(`读数（结构化）：\n${JSON.stringify(item.data)}`)
    }
  }
  lines.push('下游只以这份包为准：不再调取数工具；读不到/失败/过期/失龄的照 status/reason 写缺口，不重试、不另找来源。')
  return lines.join('\n')
}

/**
 * 取数类工具（写帖群内除苍鳞素材单外禁用）：能力只读工具名，不含候选工具/记录/交付/管理。
 * 平台用此表判断哪些 MCP 调用要回 `pack-readonly`/`pack-ref`。
 */
export const POST_SOURCE_PACK_READ_TOOL_NAMES = [
  'get_news_material', 'get_news_sentiment_item', 'get_latest_conclusion', 'get_cross_asset_snapshot',
  'get_macro_market_snapshot', 'get_macro_rates_snapshot', 'get_daily_pulse', 'get_evidence_excerpt',
  'query_macro_calendar', 'get_policy_path', 'get_source_health', 'get_blogger_posts',
  'query_news_sentiment', 'get_intelligence_timeline', 'get_market_analysis_context',
  'get_funding_rate_history', 'get_open_interest_history', 'query_impact_timeline'
] as const

const readToolSet = new Set<string>(POST_SOURCE_PACK_READ_TOOL_NAMES)

export function isPostSourcePackReadTool(toolName: string): boolean {
  return readToolSet.has(toolName)
}

/** 规范化参数（键序不影响）：取数闸缓存键与 canonical ref 共用这一处，不再各算一套。 */
export function canonicalSourcePackArgs(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'undefined'
  if (Array.isArray(value)) return `[${value.map(canonicalSourcePackArgs).join(',')}]`
  const record = value as Record<string, unknown>
  return `{${Object.keys(record).sort().map((key) => `${JSON.stringify(key)}:${canonicalSourcePackArgs(record[key])}`).join(',')}}`
}

function sourcePackRefDigestOf(value: unknown): string {
  return createHash('sha256').update(canonicalSourcePackArgs(value)).digest('hex').slice(0, 8)
}

/**
 * 写帖群取数闸与苍鳞 sourcePack 共用的唯一 ref 生成：
 * 放行取数时回执带 `sourcePackRef`（苍鳞照抄进 sourcePack）；后续同参只回 pack-ref，ref 在包内必能命中。
 */
export function postSourcePackRefOf(toolName: string, args: unknown): string {
  const record = recordOf(args)
  const rawItemId = textOf(record?.itemId)
  const itemId = rawItemId ?? ''
  if (toolName === 'get_news_material') {
    return itemId === '' ? `news:q:${sourcePackRefDigestOf(args)}` : `news:${itemId}`
  }
  if (toolName === 'get_news_sentiment_item') {
    return itemId === '' ? `sentiment:q:${sourcePackRefDigestOf(args)}` : `sentiment:${itemId}`
  }
  if (toolName === 'get_blogger_posts') {
    return itemId === '' ? `blogger-post:q:${sourcePackRefDigestOf(args)}` : `blogger-post:${itemId}`
  }
  return `reading:${toolName}:${sourcePackRefDigestOf(args)}`
}
