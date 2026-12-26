/**
 * 酉鸡 08:00 新档发布路径（纯派生，无 IO）：`strategyCall` + 冻结快照 + 共享配置 → RecordRevision。
 *
 * 代码冻结的字段（技术契约 §1.2 / §3.2）都在这里算：起点价、σ、中性带、关键位、失效条件解析、
 * 置信档与理由、到期时刻、失效条件级别解析与读数基准；模型输出本身不写这些。
 * 只读快照事实、不重算原主数据；缺核心读数按契约给 no-call 码（价格缺失时发布 fail-closed）。
 */
import type { AgentEvidenceRef, AgentFact, EvidenceSnapshot } from '@platform/ai/analysis-run/contracts/analysisEvidence'
import { buildAnalysisReferenceMap } from '@platform/ai/analysis-run'
import { DEFAULT_EVENT_TRADE_ASSET_CONFIG } from '@capabilities/event-trade'

import type { StrategyCallCall, StrategyCallDraft } from '../analysis/strategyCallShape'
import type {
  ChangeSinceLast,
  ChartSeriesBlock,
  ConfidenceReasonCode,
  HorizonVerdict,
  InstrumentVerdict,
  InvalidationCondition,
  KeyLevel,
  NoCallCode,
  NoCallReason,
  PriceBasis,
  ReadingCardKey,
  ReadingFactGroup,
  ReadingFactSource,
  ReadingsBlock,
  RecordRevision,
  ResolvedInvalidation,
  Sigma20d,
  VerdictDirection,
  VerdictHorizon,
  VerdictInstrument
} from '../contracts/verdictRecord'
import { marketOpenRecordIdOf, READING_CARD_KEYS, verdictExpiresAtOf } from '../contracts/verdictRecord'
import { dailyOpenInstantFor } from '../jobs/dailyOpenSlot'
import { slotDedupeDay } from '../jobs/sessionSlotCoverage'
import { marketOpenSchedulePolicy } from '../jobs/sessionSlotSchedule'

export type DerivationSnapshot = Pick<EvidenceSnapshot, 'id' | 'snapshotHash' | 'asOf' | 'facts'> & Readonly<{
  missingDomains?: readonly string[]
  evidenceRefs?: readonly AgentEvidenceRef[]
  caveats?: readonly string[]
}>

export type DailyStrategyRunIdentity = Readonly<{ id: string; triggerKey: string; queuedAt: string }>

const INSTRUMENTS: readonly VerdictInstrument[] = Object.freeze(['btc', 'eth'])
const CALENDAR_CARD_METRICS = new Set(['scheduled-at', 'scheduled-date', 'event-name', 'importance'])
/** 日历域的全部事实型指标（卡片只画前四个；其余进来源索引，不丢）。 */
const CALENDAR_FACT_METRICS = new Set([
  'scheduled-at', 'scheduled-date', 'event-name', 'importance', 'lifecycle-state', 'official-release-date',
  'actual', 'previous', 'consensus', 'surprise',
  'reader-entered-actual', 'reader-entered-consensus', 'reader-entered-surprise'
])
/** 纳指事实的 subject（真指数 USTEC / 代币化代理 QQQUSDT，与跨资产投影同一词）。 */
const NASDAQ_INDEX_SUBJECTS = new Set(['USTEC', 'QQQUSDT'])
const READING_CARD_SOURCE_DOMAIN: Readonly<Record<ReadingCardKey, string>> = Object.freeze({
  rates: 'macro', usd: 'macro', gold: 'macro', nasdaq: 'cross-asset',
  funding: 'funding', capital: 'capital', sentiment: 'sentiment', calendar: 'macro'
})
const EVIDENCE_DOMAINS = ['cross-asset', 'rates', 'derivatives', 'capital', 'sentiment', 'calendar'] as const
type EvidenceDomain = (typeof EVIDENCE_DOMAINS)[number]

const CONFIGURED_INSTRUMENTS: readonly VerdictInstrument[] = INSTRUMENTS.filter(
  (instrument) => DEFAULT_EVENT_TRADE_ASSET_CONFIG.crypto[instrument] !== undefined
)

function priceBasisOf(instrument: VerdictInstrument): PriceBasis {
  const venue = DEFAULT_EVENT_TRADE_ASSET_CONFIG.crypto[instrument]
  const perp = venue === 'perp'
  return {
    sourceId: perp ? 'binance-futures-positioning' : 'binance-spot-market',
    symbol: instrument === 'btc' ? 'BTCUSDT' : 'ETHUSDT',
    kind: perp ? 'perp' : 'spot',
    quoteCurrency: 'USDT'
  }
}

const factOf = (facts: readonly AgentFact[], subject: string, metric: string): AgentFact | undefined =>
  facts.find((fact) => fact.subject.toUpperCase() === subject.toUpperCase() && fact.metric === metric)

function numberOf(fact: AgentFact | undefined): number | undefined {
  if (fact === undefined) return undefined
  if (typeof fact.value === 'number' && Number.isFinite(fact.value)) return fact.value
  if (typeof fact.value === 'string' && fact.value.trim() !== '') {
    const parsed = Number(fact.value)
    if (Number.isFinite(parsed)) return parsed
  }
  return undefined
}

const stringOf = (fact: AgentFact | undefined): string | undefined =>
  typeof fact?.value === 'string' && fact.value.trim() !== '' ? fact.value : undefined

/** 快照事实属哪个证据域（六域：跨资产 / 利率 / 衍生品 / 资金 / 情绪 / 日程）；认不出不算域。 */
function evidenceDomainOfFact(fact: Readonly<{ domain: string; metric: string }>): EvidenceDomain | undefined {
  switch (fact.domain) {
    case 'cross-asset': return 'cross-asset'
    case 'funding': return 'derivatives'
    case 'capital': return 'capital'
    case 'sentiment': return 'sentiment'
    case 'macro': return CALENDAR_CARD_METRICS.has(fact.metric) ? 'calendar' : 'rates'
    default: return undefined
  }
}

/** 读数引用（`capability:metric:subject`）落回快照事实：按能力 ↔ domain 反查 + metric + subject。 */
function readingFactOf(facts: readonly AgentFact[], reading: Readonly<{ capability: string; metric: string; subject: string }>): AgentFact | undefined {
  const subject = reading.subject.toUpperCase()
  const matches = facts.filter((fact) => fact.metric === reading.metric && fact.subject.toUpperCase() === subject)
  if (matches.length === 0) return undefined
  return matches.find((fact) => {
    switch (reading.capability) {
      case 'market-watch': return fact.domain === 'cross-asset'
      case 'derivatives': return fact.domain === 'funding'
      case 'funds-ledger': return fact.domain === 'capital'
      case 'sentiment': return fact.domain === 'sentiment'
      case 'macro-research': return fact.domain === 'macro' && !CALENDAR_CARD_METRICS.has(fact.metric)
      case 'event-watch': return fact.domain === 'macro' && CALENDAR_CARD_METRICS.has(fact.metric)
      default: return false
    }
  }) ?? matches[0]
}

type LevelFacts = Readonly<{
  /** 核心价缺（price-unavailable）时按「缺价不给 start-price」省略；不补 0。 */
  startPrice?: number
  high24h?: Readonly<{ value: number; fact: AgentFact }>
  low24h?: Readonly<{ value: number; fact: AgentFact }>
  high7d?: Readonly<{ value: number; fact: AgentFact }>
  low7d?: Readonly<{ value: number; fact: AgentFact }>
  anyHistory: boolean
}>

function levelFactsOf(facts: readonly AgentFact[], instrument: VerdictInstrument, asOf: string): LevelFacts {
  const subject = instrument.toUpperCase()
  const rawStart = numberOf(factOf(facts, subject, 'start-price'))
  const startPrice = rawStart !== undefined && rawStart > 0 ? rawStart : undefined
  const read = (metric: string): Readonly<{ value: number; fact: AgentFact }> | undefined => {
    const fact = factOf(facts, subject, metric)
    const value = numberOf(fact)
    return fact !== undefined && value !== undefined && value > 0 ? { value, fact } : undefined
  }
  const high24h = read('24h-high')
  const low24h = read('24h-low')
  const high7d = read('7d-high')
  const low7d = read('7d-low')
  void asOf
  return {
    ...(startPrice === undefined ? {} : { startPrice }),
    high24h, low24h, high7d, low7d,
    anyHistory: high24h !== undefined || low24h !== undefined || high7d !== undefined || low7d !== undefined
  }
}

function keyLevelsOf(levels: LevelFacts, asOf: string): Readonly<{ above: KeyLevel | null; below: KeyLevel | null }> {
  // 缺核心价时无法相对起点价定上下方（不给假价位）；历史高低仍在快照 facts 里。
  if (levels.startPrice === undefined) return { above: null, below: null }
  const startPrice = levels.startPrice
  const candidates = [
    ...(levels.high24h === undefined ? [] : [{ price: levels.high24h.value, basis: '24h-high' as const, observedAt: levels.high24h.fact.observedAt ?? asOf }]),
    ...(levels.high7d === undefined ? [] : [{ price: levels.high7d.value, basis: '7d-high' as const, observedAt: levels.high7d.fact.observedAt ?? asOf }])
  ].filter((entry) => entry.price > startPrice).sort((left, right) => left.price - right.price)
  const lower = [
    ...(levels.low24h === undefined ? [] : [{ price: levels.low24h.value, basis: '24h-low' as const, observedAt: levels.low24h.fact.observedAt ?? asOf }]),
    ...(levels.low7d === undefined ? [] : [{ price: levels.low7d.value, basis: '7d-low' as const, observedAt: levels.low7d.fact.observedAt ?? asOf }])
  ].filter((entry) => entry.price < startPrice).sort((left, right) => right.price - left.price)
  return { above: candidates[0] ?? null, below: lower[0] ?? null }
}

function resolvedLevelOf(condition: InvalidationCondition, levels: LevelFacts): number | undefined {
  if (condition.kind !== 'price') return undefined
  switch (condition.levelRef) {
    case 'start-price': return levels.startPrice
    case '24h-high': return levels.high24h?.value
    case '24h-low': return levels.low24h?.value
    case '7d-high': return levels.high7d?.value
    case '7d-low': return levels.low7d?.value
    default: return undefined
  }
}

function resolveInvalidations(
  conditions: readonly InvalidationCondition[],
  levels: LevelFacts,
  facts: readonly AgentFact[],
  asOf: string
): readonly ResolvedInvalidation[] {
  return conditions.map((condition) => {
    if (condition.kind === 'price') {
      const resolvedLevel = resolvedLevelOf(condition, levels)
      return { condition, ...(resolvedLevel === undefined ? {} : { resolvedLevel }) }
    }
    const fact = readingFactOf(facts, condition.reading)
    const value = numberOf(fact)
    const baseline = fact !== undefined && value !== undefined
      ? { value, observedAt: fact.observedAt ?? asOf, sourceId: fact.sourceId }
      : null
    return { condition, baseline }
  })
}

function sigmaOf(facts: readonly AgentFact[], subject: string): Sigma20d {
  const value = numberOf(factOf(facts, subject, 'sigma20d'))
  const resolutionRaw = stringOf(factOf(facts, subject, 'sigma20d-resolution'))
  const resolution = resolutionRaw === '5m' || resolutionRaw === '1h' || resolutionRaw === 'mixed' ? resolutionRaw : null
  if (value === undefined || value <= 0) {
    return {
      value: null,
      sampleCount: numberOf(factOf(facts, subject, 'sigma20d-sample-count')) ?? 0,
      method: 'utc-day-close-returns-20d-v1',
      fromDay: stringOf(factOf(facts, subject, 'sigma20d-from-day')) ?? '',
      toDay: stringOf(factOf(facts, subject, 'sigma20d-to-day')) ?? '',
      resolution,
      missingReason: stringOf(factOf(facts, subject, 'sigma20d-missing-reason')) ?? 'sigma-unavailable'
    }
  }
  return {
    value,
    sampleCount: numberOf(factOf(facts, subject, 'sigma20d-sample-count')) ?? 0,
    method: 'utc-day-close-returns-20d-v1',
    fromDay: stringOf(factOf(facts, subject, 'sigma20d-from-day')) ?? '',
    toDay: stringOf(factOf(facts, subject, 'sigma20d-to-day')) ?? '',
    resolution
  }
}

const isOpposite = (direction: VerdictDirection, other: VerdictDirection): boolean =>
  (direction === 'bullish' && other === 'bearish') || (direction === 'bearish' && other === 'bullish')

/** 支持/反对域数：`why` / `counterEvidence` 引用的读数落在哪些证据域（去重；同一域两边都出现就两边都算）。 */
function evidenceBalanceOf(
  call: StrategyCallCall,
  facts: readonly AgentFact[],
  evidenceRefs: readonly AgentEvidenceRef[]
): Readonly<{ support: number; oppose: number }> {
  const map = buildAnalysisReferenceMap({ facts, evidenceRefs })
  const factById = new Map(facts.map((fact) => [fact.factId, fact]))
  const handleToFactId = new Map<string, string>()
  for (const [factId, handle] of map.factHandleById) handleToFactId.set(handle, factId)
  const domainsOf = (refs: readonly string[]): Set<EvidenceDomain> => {
    const domains = new Set<EvidenceDomain>()
    for (const ref of refs) {
      const fact = factById.get(handleToFactId.get(ref) ?? ref)
      if (fact === undefined) continue
      const domain = evidenceDomainOfFact(fact)
      if (domain !== undefined) domains.add(domain)
    }
    return domains
  }
  return { support: domainsOf(call.why.readingRefs).size, oppose: domainsOf(call.counterEvidence.readingRefs).size }
}

function missingEvidenceDomainsOf(missingDomains: readonly string[]): ReadonlySet<EvidenceDomain> {
  const missing = new Set<EvidenceDomain>()
  for (const domain of missingDomains) {
    if (domain === 'cross-asset') missing.add('cross-asset')
    else if (domain === 'funding') missing.add('derivatives')
    else if (domain === 'capital') missing.add('capital')
    else if (domain === 'sentiment') missing.add('sentiment')
    else if (domain === 'macro') { missing.add('rates'); missing.add('calendar') }
  }
  return missing
}

type ConfidenceResult = Readonly<{
  confidence: 'high' | 'medium' | 'low' | null
  confidenceReasons: readonly Readonly<{ code: ConfidenceReasonCode; missingDomains?: number; supportDomains?: number; opposeDomains?: number }>[]
}>

/** 置信档与理由（产品 §10.6，按顺序判定；模型不自报）。 */
export function confidenceOf(input: Readonly<{
  direction24h: VerdictDirection
  direction7d: VerdictDirection
  direction30d: VerdictDirection
  missingDomains: readonly string[]
  supportDomains: number
  opposeDomains: number
}>): ConfidenceResult {
  if (input.direction24h === 'no-call') return { confidence: null, confidenceReasons: [] }
  const missingCount = missingEvidenceDomainsOf(input.missingDomains).size
  const opposite = isOpposite(input.direction24h, input.direction7d) || isOpposite(input.direction24h, input.direction30d)
  const allSame = input.direction24h === input.direction7d && input.direction7d === input.direction30d
  const support = input.supportDomains
  const oppose = input.opposeDomains
  const low = opposite || missingCount >= 2 || support <= 1 || oppose >= support
  const high = !low && missingCount === 0 && allSame && support >= 3 && support - oppose >= 2
  const confidence = low ? 'low' : high ? 'high' : 'medium'
  const reasons: Array<{ code: ConfidenceReasonCode; missingDomains?: number; supportDomains?: number; opposeDomains?: number }> = []
  if (confidence === 'high') {
    reasons.push({ code: 'aligned-and-complete' })
  } else {
    if (opposite) reasons.push({ code: 'direction-opposite' })
    if (!allSame && !opposite) reasons.push({ code: 'inconsistent' })
    if (missingCount > 0) reasons.push({ code: 'missing-domains', missingDomains: missingCount })
    if (support <= 1) reasons.push({ code: 'few-support', supportDomains: support, opposeDomains: oppose })
    else if (oppose >= support) reasons.push({ code: 'oppose-not-less', supportDomains: support, opposeDomains: oppose })
    else if (reasons.length === 0) reasons.push({ code: 'support-oppose', supportDomains: support, opposeDomains: oppose })
  }
  return { confidence, confidenceReasons: reasons.slice(0, 2) }
}

function changeSinceLastOf(call: StrategyCallCall, facts: readonly AgentFact[], subject: string): ChangeSinceLast {
  const state = stringOf(factOf(facts, subject, 'previous-call-state'))
  if (state === 'none') return { state: 'first' }
  if (state !== 'available') return { state: 'unreadable' }
  if (call.changeSinceLast === undefined) return { state: 'unreadable' }
  return {
    state: 'present',
    verdict: call.changeSinceLast.verdict,
    changed: call.changeSinceLast.changed,
    why: call.changeSinceLast.why,
    readingRefs: call.changeSinceLast.readingRefs
  }
}

function horizonsOf(
  call: StrategyCallCall,
  instrument: VerdictInstrument,
  publishedAt: string,
  codes: readonly NoCallCode[],
  resolvedInvalidation: readonly ResolvedInvalidation[],
  asOf: string
): readonly HorizonVerdict[] {
  const coreMissing = codes.length > 0
  const build = (horizon: VerdictHorizon): HorizonVerdict => {
    const rawDirection = horizon === '24h' ? call.direction24h : horizon === '7d' ? call.direction7d : call.direction30d
    const rawReason = horizon === '24h' ? call.noCallReason24h : horizon === '7d' ? call.noCallReason7d : call.noCallReason30d
    const direction: VerdictDirection = coreMissing ? 'no-call' : rawDirection
    let noCallReason: NoCallReason | null = null
    if (direction === 'no-call') {
      noCallReason = coreMissing
        ? { by: 'code', codes: [...codes] }
        : { by: 'model', text: rawReason ?? '' }
    }
    const allocation = horizon === '24h' && direction !== 'no-call' ? call.allocation24h : null
    const expiresAt = verdictExpiresAtOf(publishedAt, horizon)
    const invalidation = horizon === '24h' && direction !== 'no-call' ? resolvedInvalidation : []
    const watchpoints = call.watchpoints
      .filter((point) => point.horizon === horizon)
      .map((point) => ({ text: point.text, windowEnd: expiresAt }))
    void instrument; void asOf
    return { horizon, direction, noCallReason, allocation, expiresAt, invalidation, watchpoints }
  }
  return [build('24h'), build('7d'), build('30d')]
}

export type DailyStrategyDerivation = Readonly<{
  recordId: string
  scheduledFor: string
  revision: RecordRevision
  readings: ReadingsBlock
  charts: ChartSeriesBlock
}>

export function deriveDailyStrategyRevision(input: Readonly<{
  run: DailyStrategyRunIdentity
  strategyCall: StrategyCallDraft
  snapshot: DerivationSnapshot
  now: string
  timeZone: string
  version: number
}>): DailyStrategyDerivation {
  const { run, strategyCall, snapshot, version } = input
  const nowMs = Date.parse(input.now)
  if (!Number.isFinite(nowMs)) throw new Error('market-open-publish-invalid-now')
  const scheduledSlot = dailyOpenInstantFor(run.queuedAt, input.timeZone)
  if (scheduledSlot === null) throw new Error('market-open-scheduled-for-unavailable')
  const scheduledFor = scheduledSlot.at
  const publishedAt = new Date(nowMs).toISOString()
  const manualRefresh = run.triggerKey === 'manual.refresh' || run.triggerKey === 'manual.initial'
  if (!manualRefresh && nowMs >= scheduledSlot.atMs + marketOpenSchedulePolicy.dailyCutoffAfterMs) {
    throw new Error('market-open-publish-after-cutoff')
  }
  const recordId = marketOpenRecordIdOf(slotDedupeDay(scheduledFor))
  const facts = snapshot.facts
  const asOf = snapshot.asOf
  const missingDomains = snapshot.missingDomains ?? []
  const instruments: InstrumentVerdict[] = CONFIGURED_INSTRUMENTS.map((instrument) => {
    const call = strategyCall.calls.find((entry) => entry.instrument === instrument)
    if (call === undefined) throw new Error(`market-open-publish-call-missing:${instrument}`)
    const subject = instrument.toUpperCase()
    const levels = levelFactsOf(facts, instrument, asOf)
    const sigma = sigmaOf(facts, subject)
    const codes: NoCallCode[] = []
    if (levels.startPrice === undefined) codes.push('price-unavailable')
    if (!levels.anyHistory) codes.push('price-history-unavailable')
    if (sigma.value === null) codes.push('sigma-unavailable')
    const resolvedInvalidation = resolveInvalidations(call.invalidation24h, levels, facts, asOf)
    const horizons = horizonsOf(call, instrument, publishedAt, codes, resolvedInvalidation, asOf)
    const main24h = horizons[0]!
    const balance = evidenceBalanceOf(call, facts, snapshot.evidenceRefs ?? [])
    const confidence = confidenceOf({
      direction24h: main24h.direction,
      direction7d: horizons[1]!.direction,
      direction30d: horizons[2]!.direction,
      missingDomains,
      supportDomains: balance.support,
      opposeDomains: balance.oppose
    })
    const sigma20d: Sigma20d = sigma
    // 核心价缺失（price-unavailable）：省略 `startPrice` 字段（不补 0），记录其余字段照出、该只三周期 no-call；
    // 契约 `InstrumentVerdict.startPrice` 为可选，读侧/页面须按缺失处理。
    return {
      instrument,
      priceBasis: priceBasisOf(instrument),
      ...(levels.startPrice === undefined ? {} : { startPrice: levels.startPrice }),
      sigma20d,
      neutralReturnBand: sigma.value === null || levels.startPrice === undefined ? null : { upper: 0.5 * sigma.value, lower: -0.5 * sigma.value },
      keyLevels: keyLevelsOf(levels, asOf),
      confidence: confidence.confidence,
      confidenceReasons: confidence.confidenceReasons,
      horizons,
      why: { text: call.why.text, readingRefs: call.why.readingRefs },
      impactOnInstrument: call.impactOnInstrument,
      counterEvidence: { text: call.counterEvidence.text, readingRefs: call.counterEvidence.readingRefs },
      weighBack: call.weighBack,
      flipConditions: call.flipConditions.map((condition) => ({
        text: condition.text, toDirection: condition.toDirection, readingRefs: condition.readingRefs
      })),
      changeSinceLast: changeSinceLastOf(call, facts, subject)
    }
  })
  const revision: RecordRevision = {
    recordId,
    slotKey: recordId,
    version,
    publishedAt,
    scheduledFor,
    dataCutoff: asOf,
    runId: run.id,
    snapshot: { id: snapshot.id, sha256: snapshot.snapshotHash },
    instruments,
    ...(manualRefresh ? { manualRefresh: true } : {}),
    transmission: strategyCall.transmission
  }
  const readings = readingsBlockOf(snapshot)
  const charts: ChartSeriesBlock = {
    schemaVersion: 1,
    asOf,
    series: instruments.flatMap((instrument) =>
      (['24h', '7d'] as const).map((window) => ({
        key: `${instrument.instrument}-${window}`,
        state: 'missing' as const,
        reasonCode: 'series-not-frozen',
        points: []
      })))
  }
  return { recordId, scheduledFor, revision, readings, charts }
}

/** 事实归属的依据读数卡（7 张卡 + 日程；跨资产里的 BTC/ETH/关键位等不进依据卡，只进来源索引）。 */
function readingGroupOfFact(fact: Pick<AgentFact, 'domain' | 'subject' | 'metric'>): ReadingFactGroup {
  if (fact.domain === 'macro') {
    if (fact.subject === 'us-treasury' || fact.metric.startsWith('us-') || fact.metric.startsWith('policy-')) return 'rates'
    if (fact.subject === 'usd-index' || fact.metric.startsWith('dollar-index-')) return 'usd'
    if (fact.subject === 'gold' || fact.metric.startsWith('gold-')) return 'gold'
    if (CALENDAR_FACT_METRICS.has(fact.metric)) return 'calendar'
    return 'other'
  }
  if (fact.domain === 'cross-asset') return NASDAQ_INDEX_SUBJECTS.has(fact.subject) ? 'nasdaq' : 'cross-asset'
  if (fact.domain === 'funding' || fact.domain === 'capital' || fact.domain === 'sentiment') return fact.domain
  return 'other'
}

/** 原主能力 id（来源归属；读者面名称由展示层按 owner / group 词表翻）。 */
function readingOwnerOfFact(fact: Pick<AgentFact, 'domain' | 'sourceId'>, group: ReadingFactGroup): string {
  if (fact.sourceId === 'market-open-verdicts') return 'market-open'
  switch (group) {
    case 'rates': return 'macro-research'
    case 'usd': case 'gold': case 'nasdaq': case 'cross-asset': return 'market-watch'
    case 'calendar': return 'event-watch'
    case 'funding': return 'derivatives'
    case 'capital': return 'funds-ledger'
    case 'sentiment': return 'sentiment'
    default: return fact.domain === 'macro' ? 'macro-research' : 'market-open'
  }
}

function readingsBlockOf(snapshot: DerivationSnapshot): ReadingsBlock {
  const facts = snapshot.facts.filter((fact) => fact.domain !== 'meta')
  const missing = new Set(snapshot.missingDomains ?? [])
  const caveats = snapshot.caveats ?? []
  const calendarUnavailable = caveats.some((code) => code.includes('calendar')
    && (code.includes('unavailable') || code.includes('not-wired')))
  const factsIndex: ReadingFactSource[] = facts.map((fact) => {
    const group = readingGroupOfFact(fact)
    return {
      factRef: fact.factId,
      group,
      metric: fact.metric,
      subject: fact.subject,
      owner: readingOwnerOfFact(fact, group),
      sourceId: fact.sourceId,
      ...(typeof fact.sourceLabel === 'string' && fact.sourceLabel !== '' ? { sourceLabel: fact.sourceLabel } : {}),
      ...(fact.observedAt === null || fact.observedAt === undefined ? {} : { observedAt: fact.observedAt })
    }
  })
  return {
    schemaVersion: 1,
    asOf: snapshot.asOf,
    domains: READING_CARD_KEYS.map((domain) => {
      const items = facts.filter((fact) => {
        if (readingGroupOfFact(fact) !== domain) return false
        return domain !== 'calendar' || CALENDAR_CARD_METRICS.has(fact.metric)
      })
      const state = domain === 'calendar'
        ? items.length > 0 ? 'available' as const : calendarUnavailable ? 'missing' as const : 'empty' as const
        : items.length > 0 ? 'available' as const
          : missing.has(READING_CARD_SOURCE_DOMAIN[domain]) ? 'missing' as const : 'empty' as const
      return {
        domain,
        state,
        items: items.map((fact) => ({
          metric: fact.metric,
          subject: fact.subject,
          value: fact.value,
          ...(fact.unit === null || fact.unit === undefined ? {} : { unit: fact.unit }),
          ...(fact.observedAt === null || fact.observedAt === undefined ? {} : { observedAt: fact.observedAt }),
          sourceId: fact.sourceId,
          sourceLabel: fact.sourceLabel,
          factRef: fact.factId
        }))
      }
    }),
    facts: factsIndex
  }
}

const DIRECTION_LABEL: Readonly<Record<'zh-CN' | 'en-US', Readonly<Record<VerdictDirection, string>>>> = {
  'zh-CN': { bullish: '看涨', bearish: '看跌', range: '震荡', 'no-call': '今天不判断' },
  'en-US': { bullish: 'bullish', bearish: 'bearish', range: 'range', 'no-call': 'no call' }
}
const ALLOCATION_LABEL: Readonly<Record<'zh-CN' | 'en-US', Readonly<Record<'less' | 'normal' | 'more', string>>>> = {
  'zh-CN': { less: '少', normal: '照常', more: '多' },
  'en-US': { less: 'less', normal: 'normal', more: 'more' }
}

/** 给分析运行仓（殿时间轴/运行摘要）用的记录输出：从已冻结 RecordRevision 派生，不另起模型调用。 */
export function dailyStrategyAnalysisOutputOf(
  revision: RecordRevision,
  language: 'zh-CN' | 'en-US' = 'zh-CN'
): Readonly<Record<string, unknown>> {
  const labels = DIRECTION_LABEL[language]
  const allocs = ALLOCATION_LABEL[language]
  const parts: string[] = []
  let direction: 'bullish' | 'bearish' | 'range' | 'undecided' = 'undecided'
  for (const instrument of revision.instruments) {
    const main = instrument.horizons.find((horizon) => horizon.horizon === '24h')
    if (main === undefined) continue
    const symbol = instrument.priceBasis.symbol.replace('USDT', '')
    parts.push(`${symbol} ${labels[main.direction]}${main.allocation === null ? '' : ` · ${allocs[main.allocation]}`}`)
    if (direction === 'undecided') {
      if (main.direction === 'bullish' || main.direction === 'bearish' || main.direction === 'range') direction = main.direction
    }
  }
  const changes = revision.instruments
    .map((instrument) => instrument.changeSinceLast)
    .flatMap((change) => change?.state === 'present' ? [change.why] : [])
  return {
    conclusion: {
      direction,
      summary: parts.join('；'),
      change: changes.join('；'),
      causalChain: revision.transmission?.links.map((link) => link.text).join(' → ') ?? '',
      conditions: [],
      macro: null,
      evidenceStrength: null,
      dataGaps: []
    },
    knownFacts: [],
    transmissionHypotheses: [],
    marketReaction: [],
    supportingEvidence: [],
    counterEvidence: [],
    scenarios: [],
    directions: [],
    nextCatalysts: [],
    dataCaveats: [],
    evidenceRefs: []
  }
}

// 导出给测试/读侧：这些派生是唯一一处。
export const dailyStrategyDerivationInternals = Object.freeze({
  confidenceOf,
  evidenceDomainOfFact,
  keyLevelsOf,
  resolveInvalidations
})
