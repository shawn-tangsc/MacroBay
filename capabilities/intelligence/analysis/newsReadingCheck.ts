import type { AgentFact } from '@capabilities/briefing/browser'
import { emptyAnalysisModelVocabulary, type MarketAnalysisReadableNames } from '@capabilities/shared-contracts'
import { newsReadingLabelOf } from './newsReadingLabel'

/**
 * 读数核对算子（Chief 2026-12-12 派工）：新闻里写出的数 → 与本次冻结快照的读数逐条比。
 *
 * 定位：**只陈述差异，不判真假、不给方向、零模型调用**。
 * 「新闻说错了」「这话不可信」不是这个模块的输出——它只回答「新闻写的是 X，我们此刻读到的是 Y（时刻 T）」，
 * 说不清的地方宁可记 `unparsable` 也不硬判（这是核对，不是判稿）。
 *
 * 三条口径：
 * 1. **单位与量级先归一**：万/亿/百万/十亿、`%` 与 `bp`、美元口径都换算到同一基准再比；
 * 2. **按新闻写出的位数比**：新闻写 3.1% 对快照 3.14159% 算一致（写出几位就只比几位）；
 * 3. **分不清就诚实说**：快照里没有这个指标 → `missing`（不编值）；量纲对不上、名字认不出 → `unparsable`。
 *
 * 输出里的 `snapshot.asOf` 是原始 ISO；要上屏时按平台的时刻格式化再写，本模块不自己拼日期。
 */
export type ReadingCheckFact = Readonly<{
  metric: string
  /**
   * 读数的主语（BTC / ETH / stablecoins…）：同一个指标 id 在两条主语上各有一份
   * （`etf-net-flow-usd` 既有 BTC 也有 ETH），不带上就会互相覆盖。
   */
  subject?: string
  /** 人话名（新闻里可能这么写，如「BTC 现货 ETF 1 日净流入」）。 */
  label?: string
  value: number
  unit?: string | null
  observedAt: string
  evidenceRefId?: string
}>

export type NewsReadingCheckUnitKind = 'percent' | 'money' | 'count' | 'ratio' | 'number' | 'scaled'

export type NewsReadingCheckVerdict = 'match' | 'mismatch' | 'missing' | 'unparsable'

export type NewsReadingClaim = Readonly<{
  metric: string
  claimed: Readonly<{ value: number; unit?: string; text: string }>
  snapshot?: Readonly<{ value: number; unit?: string | null; asOf: string; evidenceRefId?: string }>
  verdict: NewsReadingCheckVerdict
  note?: string
}>

export type NewsReadingCheckResult = Readonly<{
  checks: readonly NewsReadingClaim[]
  /** 抽不出、或认不出是哪个指标的条数（诚实计数，不并进 checks）。 */
  unparsed: number
}>

export type NewsReadingCheckInput = Readonly<{
  /** 标题 + 事实句（新闻自己写的那几句）：只从这里抽数。 */
  claimText: string
  /** 本次快照里的读数：有值、有单位、有时刻。 */
  readings: readonly ReadingCheckFact[]
  /**
   * 指标目录（可以比快照大：注册表或上一份快照里的读数名）。
   * **给了才能区分 `missing`（认识这个名字、快照里没有）与认不出**；不给则一律记 `unparsed`。
   */
  knownMetrics?: readonly Readonly<Pick<ReadingCheckFact, 'metric' | 'label'> & { unit?: string | null }>[]
  /** 这次核对发生在什么时候（只用于说明，不参与比较）。 */
  asOf: string
}>

const MONEY_SCALE: Readonly<Record<string, number>> = Object.freeze({
  万亿: 1e12, 亿: 1e8, 千万: 1e7, 百万: 1e6, 十亿: 1e9, 万: 1e4, 千: 1e3
})

const NUMBER_PATTERN = /(-?\d[\d,]*(?:\.\d+)?)(?:\s*(万亿|千万|百万|十亿|亿|万|千))?(?:\s*(个百分点|个基点|基点|%|bp|BP|美元|美金|USD|元|枚|张|份|倍))?/u

/** 日期/时刻/计数这类不是读数的数：紧跟着这些字的一律不算（不算进 unparsed）。
 *  「24 小时」「1 个交易日」里的数也是时长，不是读数——复合词要按长的先认。 */
const NON_CLAIM_SUFFIX = /^[\s]*(?:个小时|小时|分钟|个交易日|交易日|个月|周|天|月|日|号|年|时|分|秒|点|条|个|家|次|位|人|版|类|项|成)/u
const NON_CLAIM_PREFIX = /(?:月|日|年|时|分|秒|第)$/u

export function checkNewsReadings(input: NewsReadingCheckInput): NewsReadingCheckResult {
  const text = input.claimText.replace(/[−–—]/gu, '-')
  const snapshot = latestByMetric(input.readings, input.asOf)
  const catalog = catalogOf(snapshot, input.knownMetrics)

  const checks: NewsReadingClaim[] = []
  let unparsed = 0
  const segments = segmentsOf(text)
  for (const token of claimTokensOf(text)) {
    // 只拿**这个数之前**的那一段去找指标名：括号里的「（稳定币 1 日 -1.92 亿）」才对得上，
    // 同一段后面顺嘴提到的「2805 亿存量」不会被算到同一条读数上。
    const segment = segments.find(item => token.index >= item.start && token.index < item.end)
    const before = segment === undefined ? '' : segment.text.slice(0, token.index - segment.start)
    const fact = before === '' ? undefined : matchReading(before, snapshot)
    if (fact !== undefined) {
      checks.push(compareWith(token, fact))
      continue
    }
    const known = before === '' ? undefined : matchKnown(before, catalog, new Set(snapshot.keys()))
    if (known !== undefined) {
      checks.push({
        metric: known.metric,
        claimed: { value: token.value, ...(token.unit === undefined ? {} : { unit: token.unit }), text: token.text },
        verdict: 'missing',
        note: '这份快照里没有这条读数，未比较。'
      })
      continue
    }
    unparsed += 1
  }
  return { checks, unparsed }
}

type ClaimToken = Readonly<{
  text: string
  value: number
  unit?: string
  kind: NewsReadingCheckUnitKind
  /** 换算到该量纲基准后的值（钱→美元、bp→百分点、万/亿已乘）。 */
  base: number
  /** 新闻写出的小数位（决定比较容差）。 */
  decimals: number
  /** 换算系数：容差要跟着它走（1.2 亿的容差是 0.05 亿，不是 0.05 美元）。 */
  factor: number
  index: number
}>

function claimTokensOf(text: string): readonly ClaimToken[] {
  const tokens: ClaimToken[] = []
  const pattern = new RegExp(NUMBER_PATTERN.source, 'gu')
  for (let match = pattern.exec(text); match !== null; match = pattern.exec(text)) {
    const index = match.index
    const numberText = match[1] ?? ''
    const scaleText = match[2]
    const unitText = match[3]
    if (!isClaimNumber(text, index, numberText, scaleText, unitText)) continue
    const value = Number(numberText.replace(/,/gu, ''))
    if (!Number.isFinite(value)) continue
    const parsed = unitOf(scaleText, unitText)
    const factor = parsed.kind === 'percent' && parsed.bp ? parsed.scale / 100 : parsed.scale
    tokens.push({
      text: match[0].trim(),
      value,
      ...(unitText === undefined ? {} : { unit: unitText }),
      kind: parsed.kind,
      base: value * factor,
      decimals: decimalsOf(numberText),
      factor,
      index
    })
  }
  return tokens
}

/** 这个数是不是「一条读数」：日期、时刻、第几条这些不是（既不出判定，也不进 unparsed）。 */
function isClaimNumber(text: string, index: number, numberText: string, scaleText: string | undefined, unitText: string | undefined): boolean {
  if (scaleText !== undefined || unitText !== undefined) return true
  const before = text.slice(0, index)
  const after = text.slice(index + numberText.length)
  if (NON_CLAIM_SUFFIX.test(after)) return false
  if (NON_CLAIM_PREFIX.test(before)) return false
  // 时刻串（06:15）、日期串（12-11）：没有单位又贴着分隔符，不是读数。
  if (/^[:：-]/u.test(after) || /[:：-]$/u.test(before)) return false
  // 没有单位的裸数字：不知道量纲，认不出就记 unparsed（仍进计数）。
  return true
}

function unitOf(scaleText: string | undefined, unitText: string | undefined): Readonly<{ kind: NewsReadingCheckUnitKind; scale: number; bp: boolean }> {
  const scale = scaleText === undefined ? 1 : MONEY_SCALE[scaleText] ?? 1
  const unit = (unitText ?? '').toLowerCase()
  if (unit === '%' || unit === '个百分点') return { kind: 'percent', scale, bp: false }
  if (unit === '个基点' || unit === '基点' || unit === 'bp') return { kind: 'percent', scale, bp: true }
  if (unit === '美元' || unit === '美金' || unit === 'usd' || unit === '元') return { kind: 'money', scale, bp: false }
  if (unit === '枚' || unit === '张' || unit === '份') return { kind: 'count', scale, bp: false }
  if (unit === '倍') return { kind: 'ratio', scale, bp: false }
  // 只写了量级（「-1.92 亿」「5 万」）：中文里通常就是钱/数量，量纲由**快照那条读数**决定，
  // 所以单独成一类，比较时允许落到 money / count / number 上（scale 已经乘进 base）。
  if (scaleText !== undefined) return { kind: 'scaled', scale, bp: false }
  return { kind: 'number', scale, bp: false }
}

function snapshotKindOf(unit: string | null | undefined): NewsReadingCheckUnitKind | undefined {
  const text = (unit ?? '').trim().toLowerCase()
  if (text === '' || text === 'null') return 'number'
  if (text === '%' || text === 'percent' || text === '个百分点') return 'percent'
  if (text === 'bp' || text === '基点') return 'percent'
  if (text === 'usd' || text === '$' || text === '美元' || text === '美金' || text === '元') return 'money'
  if (text === '枚' || text === '张' || text === '份') return 'count'
  if (text === '倍') return 'ratio'
  return undefined
}

/** 单位换到基准后的快照值（bp 那一栏按 percent 存的是 0.09 这种，已是百分点）。 */
function snapshotBaseOf(fact: ReadingCheckFact, kind: NewsReadingCheckUnitKind): number {
  if (kind === 'percent' && (fact.unit ?? '').toLowerCase() === 'bp') return fact.value / 100
  return fact.value
}

function compareWith(token: ClaimToken, fact: ReadingCheckFact): NewsReadingClaim {
  const claimed = { value: token.value, ...(token.unit === undefined ? {} : { unit: token.unit }), text: token.text }
  const snapshot = {
    value: fact.value, asOf: fact.observedAt,
    ...(fact.unit === undefined ? {} : { unit: fact.unit }),
    ...(fact.evidenceRefId === undefined ? {} : { evidenceRefId: fact.evidenceRefId })
  }
  const kind = snapshotKindOf(fact.unit)
  const kindAgrees = kind !== undefined && (kind === token.kind
    || (token.kind === 'scaled' && (kind === 'money' || kind === 'count' || kind === 'number')))
  if (!kindAgrees) {
    return {
      metric: fact.metric, claimed, snapshot, verdict: 'unparsable',
      note: `新闻写 ${token.text}，快照这条读数的单位是 ${fact.unit ?? '无'}，两者对不上，未比较。`
    }
  }
  const base = snapshotBaseOf(fact, kind)
  const tolerance = 0.5 * 10 ** -token.decimals * token.factor
  const same = Math.abs(base - token.base) <= tolerance + 1e-9
  return {
    metric: fact.metric, claimed, snapshot,
    verdict: same ? 'match' : 'mismatch',
    note: `我们读到 ${formatValue(snapshot.value, fact.unit ?? null)}（${fact.observedAt}），新闻写 ${token.text}；${same ? '按它写出的位数一致' : '两处不同'}。`
  }
}

function formatValue(value: number, unit: string | null): string {
  const text = String(Number(value.toFixed(6)))
  const suffix = (unit ?? '').trim()
  // 机器单位名写进说明里要能读：percent → %，USD 保持原样（这是内部核对说明，不是读者正文）。
  const readable = suffix.toLowerCase() === 'percent' ? '%' : suffix
  return readable === '' ? text : `${text} ${readable}`
}

function decimalsOf(numberText: string): number {
  const dot = numberText.indexOf('.')
  return dot === -1 ? 0 : numberText.length - dot - 1
}

/** 同一指标多条读数时只取 asOf 之前最新的那条（同一条新闻不该拿两个时点的数比）。 */
/** 读数身份：主语 + 指标（同一指标在 BTC/ETH 上各有一份，只按指标去重会互相覆盖）。 */
export function readingFactKeyOf(fact: Readonly<Pick<ReadingCheckFact, 'metric' | 'subject'>>): string {
  return fact.subject === undefined || fact.subject === '' ? fact.metric : `${fact.subject}|${fact.metric}`
}

function latestByMetric(readings: readonly ReadingCheckFact[], asOf: string): ReadonlyMap<string, ReadingCheckFact> {
  const limit = Date.parse(asOf)
  const map = new Map<string, ReadingCheckFact>()
  for (const fact of readings) {
    const key = readingFactKeyOf(fact)
    const at = Date.parse(fact.observedAt)
    const current = map.get(key)
    if (current === undefined) { map.set(key, fact); continue }
    const currentAt = Date.parse(current.observedAt)
    const factOk = !Number.isFinite(limit) || at <= limit
    const currentOk = !Number.isFinite(limit) || currentAt <= limit
    if (factOk && !currentOk) { map.set(key, fact); continue }
    if (factOk === currentOk && at > currentAt) map.set(key, fact)
  }
  return map
}

/** 能用来认名字的（指标目录）：快照里的 + 调用方给的，按指标 id 去重。 */
function catalogOf(
  snapshot: ReadonlyMap<string, ReadingCheckFact>,
  known: NewsReadingCheckInput['knownMetrics']
): readonly Readonly<{ metric: string; label?: string; unit?: string | null }>[] {
  const seen = new Map<string, Readonly<{ metric: string; label?: string; unit?: string | null }>>()
  for (const fact of snapshot.values()) seen.set(fact.metric, { metric: fact.metric, ...(fact.label === undefined ? {} : { label: fact.label }) })
  for (const item of known ?? []) {
    if (seen.has(item.metric)) continue
    seen.set(item.metric, { metric: item.metric, ...(item.label === undefined ? {} : { label: item.label }), ...(item.unit === undefined ? {} : { unit: item.unit }) })
  }
  return [...seen.values()]
}

function normalize(text: string): string {
  return text.replace(/\s+/gu, '').toLowerCase()
}

/** 标签切词：题面里写的名字（「TC 持仓量 24 小时变化」）被模型改写成「…24 小时减少」也能对上。 */
function tokensOf(label: string): readonly string[] {
  return label.split(/[\s·、,，。;；:：/()（）]+/u).map(token => token.trim()).filter(token => token.length > 0)
}

/**
 * 一句里与该标签的吻合度：
 * - 名字整串出现 → 1（最强，且用名字的切词数打破并列）；
 * - 否则按切词命中比例：至少命中 2 个词、且 ≥60%，才认（「TC 持仓量 24 小时变化」对
 *   「TC 持仓量 24 小时减少」= 3/4）。
 * 比例相同、命中数相同 → 视为认不出（不猜）。
 */
function matchScoreOf(text: string, label: string): Readonly<{ score: number; matched: number }> {
  const whole = normalize(label)
  if (whole.length >= 2 && text.includes(whole)) return { score: 1, matched: tokensOf(label).length }
  const tokens = tokensOf(label)
  if (tokens.length < 2) return { score: 0, matched: 0 }
  const matched = tokens.filter(token => text.includes(normalize(token))).length
  const score = matched / tokens.length
  return matched >= 2 && score >= 0.6 ? { score, matched } : { score: 0, matched: 0 }
}

/** 文本里出现的最长别名（同一句里并列出现两条时取最长的；并列同长视为认不出）。 */
function longestAliasIn<T>(clause: string, items: readonly T[], aliases: (item: T) => readonly string[]): T | undefined {
  const text = normalize(clause)
  let best: T | undefined
  let bestLength = 0
  let tie = false
  for (const item of items) {
    for (const alias of aliases(item)) {
      if (!text.includes(alias)) continue
      if (alias.length > bestLength) { best = item; bestLength = alias.length; tie = false; continue }
      if (alias.length === bestLength && item !== best) tie = true
    }
  }
  return tie ? undefined : best
}

function bestMatchIn<T>(clause: string, items: readonly T[], labelOf: (item: T) => string): T | undefined {
  const text = normalize(clause)
  let best: T | undefined
  let bestScore = 0
  let bestMatched = 0
  let tie = false
  for (const item of items) {
    const { score, matched } = matchScoreOf(text, labelOf(item))
    if (score === 0) continue
    if (score > bestScore + 1e-9 || (Math.abs(score - bestScore) <= 1e-9 && matched > bestMatched)) {
      best = item
      bestScore = score
      bestMatched = matched
      tie = false
      continue
    }
    if (Math.abs(score - bestScore) <= 1e-9 && matched === bestMatched) tie = true
  }
  return tie ? undefined : best
}

function matchReading(clause: string, snapshot: ReadonlyMap<string, ReadingCheckFact>): ReadingCheckFact | undefined {
  const facts = [...snapshot.values()]
  return bestMatchIn(clause, facts, fact => fact.label ?? fact.metric)
}

function matchKnown(
  clause: string,
  catalog: ReturnType<typeof catalogOf>,
  inSnapshot: ReadonlySet<string>
): Readonly<{ metric: string }> | undefined {
  const missing = catalog.filter(item => !inSnapshot.has(item.metric))
  const found = bestMatchIn(clause, missing, item => item.label ?? item.metric)
  return found === undefined ? undefined : { metric: found.metric }
}

/** 切小段：括号、逗号、句读、冒号都断——一个数只拿它自己那一段的前文去找指标名。 */
function segmentsOf(text: string): readonly Readonly<{ text: string; start: number; end: number }>[] {
  const boundary = /[（）()、，,；;。！!？?\n：:]/u
  const segments: { text: string; start: number; end: number }[] = []
  let start = 0
  for (let index = 0; index <= text.length; index += 1) {
    const at = index === text.length ? true : boundary.test(text[index]!)
    if (!at) continue
    if (index > start) segments.push({ text: text.slice(start, index), start, end: index })
    start = index + 1
  }
  return segments
}

/** 从快照事实直接建读数清单（调用方少写一层映射；单位与时刻原样带出）。 */
export function readingFactsOf(
  facts: readonly AgentFact[],
  vocabulary: MarketAnalysisReadableNames = emptyAnalysisModelVocabulary
): readonly ReadingCheckFact[] {
  return facts
    // 只有带值的数才是读数：没有值的事实（事件名、状态串）不进核对。
    .filter(fact => typeof fact.value === 'number' && typeof fact.observedAt === 'string')
    .map(fact => ({
      metric: fact.metric,
      ...(fact.subject === null || fact.subject === '' ? {} : { subject: fact.subject }),
      // 名字与题面同一份（`newsReadingLabelOf`）：题面给什么名字、核对就认什么名字。
      label: newsReadingLabelOf({ subject: fact.subject, metric: fact.metric }, vocabulary),
      value: fact.value as number,
      unit: fact.unit,
      observedAt: fact.observedAt as string,
      ...(fact.evidenceRefId === null ? {} : { evidenceRefId: fact.evidenceRefId })
    }))
}
