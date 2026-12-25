import { NEWS_SENTIMENT_EVENT_KINDS, type NewsSentimentEventKind } from '../schema/newsSentiment'

/**
 * 突发交接（A6–A9 / S2）：单次 JSON 对象里的 `handoff` 解析与闭集/池/候选校验（#84）。
 *
 * 模型只在 `score.eventKind` 属交接候选时给 `handoff` 对象；代码按闭集、池白名单与候选
 * releaseKey 校验，池外标的剔出写进 `gaps`；不写时间戳、eventKey 或门槛结论（写侧补）。
 * 只做结构/出处校验：不按措辞拦截，缺项就是缺项，不拿假值顶。
 */
export const NEWS_HANDOFF_TYPES = Object.freeze([
  'personnel',
  'corporate-action',
  'policy',
  'geopolitical',
  'other'
] as const)
export type NewsHandoffType = (typeof NEWS_HANDOFF_TYPES)[number]

export const NEWS_HANDOFF_CONFIRMATIONS = Object.freeze(['official', 'multi-source', 'rumor'] as const)
export type NewsHandoffConfirmation = (typeof NEWS_HANDOFF_CONFIRMATIONS)[number]

/** 候选筛：只有这些 13 类事件可能成为给辰龙的突发交接候选；缺/不在集合 = 不进候选（不猜）。 */
export const NEWS_HANDOFF_CANDIDATE_EVENT_KINDS = Object.freeze([
  'corporate',
  'policy',
  'enforcement',
  'etf-approval',
  'other'
] as const)
const NEWS_HANDOFF_CANDIDATE_KINDS: ReadonlySet<NewsSentimentEventKind> = new Set<NewsSentimentEventKind>(
  NEWS_HANDOFF_CANDIDATE_EVENT_KINDS
)

export function isNewsHandoffCandidate(eventKind: string | undefined): boolean {
  if (eventKind === undefined) return false
  const kind = eventKind.trim().toLowerCase()
  if (kind.length === 0) return false
  return (NEWS_SENTIMENT_EVENT_KINDS as readonly string[]).includes(kind)
    && NEWS_HANDOFF_CANDIDATE_KINDS.has(kind as NewsSentimentEventKind)
}

/** 丑牛 event-watch 的宏观发布候选（跨源同题）：只含 eligible 场次，优先有精确时刻的。 */
export type NewsHandoffReleaseCandidate = Readonly<{
  releaseKey: string
  title: string
  scheduledAt?: string
  scheduledDate?: string
  isFomc?: boolean
}>

export type NewsHandoffAnswer = Readonly<{
  type: NewsHandoffType
  subject?: string
  fact?: string
  confirmation: NewsHandoffConfirmation
  confirmationBasis?: string
  /** 池内标的（已按池白名单过滤）。 */
  affectedSymbols: readonly string[]
  /** 模型写了但不在池内的代码——由代码剔出来（不进 `affectedSymbols`，写进 `gaps`）。 */
  outOfPoolSymbols: readonly string[]
  gaps: readonly string[]
  /** 经候选集合校验的丑牛 releaseKey；不在候选集合/没答/答非候选 → 缺席。 */
  relatedReleaseKey?: string
}>

function stripQuotes(value: string): string {
  return value.replace(/^["“”'‘’]+|["“”'‘’]+$/gu, '').trim()
}

/** JSON 数组形态的标的清单：逐项按逗号切、按池白名单过滤，池外代码进 outOfPool。 */
function splitSymbolsFromArray(
  values: readonly string[],
  pool: readonly string[]
): Readonly<{ inPool: readonly string[]; outOfPool: readonly string[] }> {
  const allowed = new Set(pool.map(symbol => symbol.trim().toUpperCase()).filter(symbol => symbol.length > 0))
  const inPool: string[] = []
  const outOfPool: string[] = []
  for (const value of values) {
    for (const raw of value.split(/[,，、;；]+/)) {
      const token = stripQuotes(raw.trim()).replace(/[.。]+$/u, '').trim()
      if (token.length === 0 || /^(无|none|null|n\/a)$/i.test(token)) continue
      const symbol = token.toUpperCase()
      if (allowed.has(symbol)) {
        if (!inPool.includes(symbol)) inPool.push(symbol)
      } else if (/^[A-Z0-9.-]{1,12}$/.test(symbol)) {
        if (!outOfPool.includes(symbol)) outOfPool.push(symbol)
      }
    }
  }
  return { inPool, outOfPool }
}

/**
 * 解析单次 JSON 对象里的 `handoff`：`type`/`confirmation` 缺或越界、或可选数组字段形状坏 →
 * 返回 `undefined`（不写交接、不猜）；其它字段缺项只缺那项，不判整条失败。
 */
export function parseNewsHandoffObject(
  value: unknown,
  pool: readonly string[],
  allowedReleaseKeys?: readonly string[]
): NewsHandoffAnswer | undefined {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return undefined
  const record = value as Readonly<Record<string, unknown>>
  const typeRaw = typeof record.type === 'string' ? record.type.trim().toLowerCase() : ''
  const confirmationRaw = typeof record.confirmation === 'string' ? record.confirmation.trim().toLowerCase() : ''
  if (!(NEWS_HANDOFF_TYPES as readonly string[]).includes(typeRaw)) return undefined
  if (!(NEWS_HANDOFF_CONFIRMATIONS as readonly string[]).includes(confirmationRaw)) return undefined
  const optionalText = (key: string): string | undefined => {
    const raw = record[key]
    if (typeof raw !== 'string') return undefined
    const text = stripQuotes(raw.trim())
    return text.length === 0 ? undefined : text
  }
  const subject = optionalText('subject')
  const fact = optionalText('fact')
  const confirmationBasis = optionalText('confirmationBasis')
  const instrumentsRaw = record.instruments
  if (instrumentsRaw !== undefined && (!Array.isArray(instrumentsRaw) || instrumentsRaw.some(item => typeof item !== 'string'))) {
    return undefined
  }
  const gapsRaw = record.gaps
  if (gapsRaw !== undefined && (!Array.isArray(gapsRaw) || gapsRaw.some(item => typeof item !== 'string'))) {
    return undefined
  }
  const { inPool, outOfPool } = splitSymbolsFromArray(
    instrumentsRaw === undefined ? [] : instrumentsRaw as readonly string[],
    pool
  )
  const gaps = [
    ...(gapsRaw === undefined ? [] : (gapsRaw as readonly string[])
      .map(item => stripQuotes(item.trim()))
      .filter(item => item.length > 0 && !/^(无|none|null|n\/a)$/i.test(item))),
    ...outOfPool.map(symbol => `池外标的：${symbol}`)
  ]
  const relatedRaw = typeof record.relatedReleaseKey === 'string' ? stripQuotes(record.relatedReleaseKey.trim()) : undefined
  const relatedReleaseKey = relatedRaw !== undefined
    && relatedRaw.length > 0
    && !/^(无|none|null|n\/a|留空)$/i.test(relatedRaw)
    && (allowedReleaseKeys ?? []).includes(relatedRaw)
    ? relatedRaw
    : undefined
  return {
    type: typeRaw as NewsHandoffType,
    ...(subject === undefined ? {} : { subject }),
    ...(fact === undefined ? {} : { fact }),
    confirmation: confirmationRaw as NewsHandoffConfirmation,
    ...(confirmationBasis === undefined ? {} : { confirmationBasis }),
    affectedSymbols: inPool,
    outOfPoolSymbols: outOfPool,
    gaps,
    ...(relatedReleaseKey === undefined ? {} : { relatedReleaseKey })
  }
}
