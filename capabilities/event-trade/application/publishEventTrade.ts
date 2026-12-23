/**
 * 事件交易 · 发布路径（辰龙技术契约 §9.3 / §9.4，B2）：把模型交上来的结论 calls[] 冻结成
 * 不可变 `EventTradeRevision` 并落库（唯一写入点 = 本路径）。
 *
 * 代码冻结：recordId / version / publishedAt / priceBasis / entry（`readInstrumentPriceAt` 5m 已收盘
 * bar，不看未来）/ expiryDueAt = entry.at + 60m / instrumentKind；美股过时段门（休市、时段未知、
 * 窗口跨休市 → 这只不判断并写原因，不拿昨收顶）。同一 eventKey 的初始结论幂等：已有记录不重复落。
 */
import type {
  EventTradeAction,
  EventTradeAllocation,
  EventTradeConfidence,
  EventTradeInstrumentKind,
  EventTradeRevision,
  MarketImplied
} from '../contracts/eventTradeRecords'
import type { EventTradeAssetConfig, EventTradeInstrument } from '../contracts/assetConfig'
import { normalizeEventTradeAssetConfig } from '../contracts/assetConfig'
import type { TradeCondition } from '../contracts/tradeCondition'
import { priceBasisFor } from './assetConfig'
import { readInstrumentPriceAt } from './instrumentPriceReader'
import { configuredEventTradeStore } from './readModels'

const TOLERANCE_MS = 5 * 60_000
const WINDOW_MS = 60 * 60_000

export type EventTradeCallDraftItem = Readonly<{
  instrument: EventTradeInstrument
  action: EventTradeAction
  allocation: EventTradeAllocation
  horizon: '60m'
  stop: readonly TradeCondition[]
  directionProbability: number
  directionProbabilityBasis: string
  confidence: EventTradeConfidence
  confidenceBasis: string
  basis: string
  evidenceRefIds: readonly string[]
}>

export type PublishEventTradeInput = Readonly<{
  eventKey: string
  eventName: string
  eventSourceType: 'scheduled' | 'sudden'
  publishedAt: string
  dataCutoff: string
  runId: string
  snapshot: Readonly<{ id: string; sha256: string }>
  why: string
  calls: readonly EventTradeCallDraftItem[]
  matchedBranch?: string
  planWorkVersion?: number
  marketImplied?: MarketImplied
  assetConfig?: EventTradeAssetConfig | unknown
  /** 'initial'（默认，幂等：已有判断不再落）/ 'manual'（窗口内手动重跑另起 version）。 */
  mode?: 'initial' | 'manual'
}>

export type PublishInstrumentOutcome =
  | Readonly<{ instrument: EventTradeInstrument; state: 'published'; recordId: string; version: number }>
  | Readonly<{ instrument: EventTradeInstrument; state: 'existing'; recordId: string; version: number }>
  | Readonly<{ instrument: EventTradeInstrument; state: 'not-judged'; reason: string }>
  | Readonly<{ instrument: EventTradeInstrument; state: 'rejected'; reason: string }>

export type PublishEventTradeResult =
  | Readonly<{ state: 'completed'; outcomes: readonly PublishInstrumentOutcome[] }>
  | Readonly<{ state: 'unavailable'; reason: string }>

function instrumentKindOf(basis: ReturnType<typeof priceBasisFor>): EventTradeInstrumentKind | undefined {
  if (basis === undefined) return undefined
  if (basis.market === 'crypto-spot') return 'crypto-spot'
  if (basis.market === 'crypto-perp') return 'crypto-perp'
  return 'us-equity'
}

function validCall(call: EventTradeCallDraftItem): string | undefined {
  if (call.action !== 'buy' && call.action !== 'sell') return 'invalid-action'
  if (call.allocation !== 'less' && call.allocation !== 'normal' && call.allocation !== 'more') return 'invalid-allocation'
  if (call.horizon !== '60m') return 'invalid-horizon'
  if (!Array.isArray(call.stop) || call.stop.length < 1 || call.stop.length > 3) return 'invalid-stop'
  if (!Number.isFinite(call.directionProbability) || call.directionProbability < 0 || call.directionProbability > 100) return 'invalid-probability'
  if (call.confidence !== 'high' && call.confidence !== 'medium' && call.confidence !== 'low') return 'invalid-confidence'
  if (typeof call.directionProbabilityBasis !== 'string' || call.directionProbabilityBasis.length === 0) return 'missing-probability-basis'
  if (typeof call.confidenceBasis !== 'string' || call.confidenceBasis.length === 0) return 'missing-confidence-basis'
  if (typeof call.basis !== 'string' || call.basis.length === 0) return 'missing-basis'
  return undefined
}

export async function publishEventTradeRevisions(input: PublishEventTradeInput): Promise<PublishEventTradeResult> {
  if (!Number.isFinite(Date.parse(input.publishedAt)) || !Number.isFinite(Date.parse(input.dataCutoff))) {
    return { state: 'unavailable', reason: 'invalid-timestamp' }
  }
  const store = configuredEventTradeStore()
  if (store === undefined) return { state: 'unavailable', reason: 'not-wired' }
  const existingRevisions = store.readRevisions()
  if (existingRevisions === undefined) return { state: 'unavailable', reason: 'store-unreadable' }

  const config: EventTradeAssetConfig = normalizeEventTradeAssetConfig(input.assetConfig ?? {})
  const outcomes: PublishInstrumentOutcome[] = []
  const seen = new Set<string>()

  for (const call of input.calls) {
    if (seen.has(call.instrument)) {
      outcomes.push(Object.freeze({ instrument: call.instrument, state: 'rejected', reason: 'duplicate-instrument' }))
      continue
    }
    seen.add(call.instrument)
    const rejection = validCall(call)
    if (rejection !== undefined) {
      outcomes.push(Object.freeze({ instrument: call.instrument, state: 'rejected', reason: rejection }))
      continue
    }
    const priceBasis = priceBasisFor(call.instrument, config)
    const instrumentKind = instrumentKindOf(priceBasis)
    if (priceBasis === undefined || instrumentKind === undefined) {
      outcomes.push(Object.freeze({ instrument: call.instrument, state: 'rejected', reason: 'symbol-not-in-pool' }))
      continue
    }
    const recordId = `zodiac-dragon:${input.eventKey}:${call.instrument}`
    const versions = existingRevisions
      .filter((revision) => revision.recordId === recordId)
      .map((revision) => revision.version)
    const latestVersion = versions.length === 0 ? 0 : Math.max(...versions)
    if (latestVersion > 0 && (input.mode ?? 'initial') === 'initial') {
      outcomes.push(Object.freeze({ instrument: call.instrument, state: 'existing', recordId, version: latestVersion }))
      continue
    }

    const reading = await readInstrumentPriceAt({
      priceBasis,
      at: input.publishedAt,
      toleranceMs: TOLERANCE_MS,
      windowMs: WINDOW_MS
    })
    if (!reading.ok) {
      outcomes.push(Object.freeze({ instrument: call.instrument, state: 'not-judged', reason: reading.reason }))
      continue
    }
    if (priceBasis.market === 'us-equity' && reading.session === 'continuous') {
      outcomes.push(Object.freeze({ instrument: call.instrument, state: 'not-judged', reason: 'session-unknown' }))
      continue
    }
    const expiryDueAt = new Date(Date.parse(input.publishedAt) + WINDOW_MS).toISOString()
    const version = latestVersion + 1
    const marketImplied: MarketImplied = input.marketImplied ?? { state: 'none' }
    const revision: EventTradeRevision = Object.freeze({
      recordId,
      version,
      eventKey: input.eventKey,
      eventName: input.eventName,
      eventSourceType: input.eventSourceType,
      instrument: call.instrument,
      instrumentKind,
      action: call.action,
      allocation: call.allocation,
      horizon: '60m',
      stop: call.stop,
      directionProbability: call.directionProbability,
      directionProbabilityBasis: call.directionProbabilityBasis,
      confidence: call.confidence,
      confidenceBasis: call.confidenceBasis,
      basis: call.basis,
      evidenceRefIds: call.evidenceRefIds,
      why: input.why,
      priceBasis,
      entry: Object.freeze({ price: reading.price, at: input.publishedAt, observedAt: reading.observedAt, resolution: '5m' as const }),
      expiryDueAt,
      publishedAt: input.publishedAt,
      dataCutoff: input.dataCutoff,
      runId: input.runId,
      snapshot: input.snapshot,
      ...(input.planWorkVersion === undefined ? {} : { planWorkVersion: input.planWorkVersion }),
      ...(input.matchedBranch === undefined ? {} : { matchedBranch: input.matchedBranch }),
      marketImplied
    })
    const written = store.appendRevision(revision)
    outcomes.push(written === 'unavailable'
      ? Object.freeze({ instrument: call.instrument, state: 'rejected', reason: 'store-write-failed' })
      : Object.freeze({ instrument: call.instrument, state: 'published', recordId, version }))
  }

  return { state: 'completed', outcomes: Object.freeze(outcomes) }
}
