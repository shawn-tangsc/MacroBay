/**
 * 辰龙 · 事件交易三档的快照补充（辰龙技术契约 §9.3 / §9.8 B3）。
 *
 * 标准五域上下文之外，事件交易档还必须冻结：
 * - 事件事实（申猴确认事件 / 丑牛发布级行：标题、时刻、实际/共识/前值、阈值、FOMC 决议桶）；
 * - 冻结的分支模板 `event-trade-branch-template`（丑牛 `branchTemplate`，辰龙不重算）；
 * - 本次可交易标的 `event-trade-eligible-instrument`（日程=配置池；突发=交接 `affectedInstruments` ∩ 池内）；
 * - 可选价位 `event-trade-level`（币：同源 24h/7d 高低 + 最近收盘；美股：报价现值）；
 * - 可选读数 `event-trade-reading`（当前注册表为空，不造）。
 *
 * 形状校验消费这些事实（`eventTradeShapeContextOf`）；缺模板/缺标的时 fail-closed，不会静默放过。
 */
import type { AgentEvidenceRef, AgentFact } from '@platform/ai/analysis-run/contracts/analysisEvidence'
import type { CrossAssetRange, CrossAssetSnapshot } from '@capabilities/market-watch/browser'
import { usEquitySymbols, type EquityQuoteResult } from '@capabilities/market-watch'
import type { MacroReleaseQuery, MacroReleaseReadResult, MacroReleaseRow } from '@capabilities/event-watch/browser'
import { structureWindowReminders } from '@capabilities/event-watch/browser'
import type { EventHandoffRecord, MonkeyHandoffReadPage } from '@capabilities/intelligence/browser'
import { fact, type AnalysisDomain } from '@capabilities/shared-contracts'

import { EVENT_TRADE_SNAPSHOT_FACT_METRICS, EVENT_TRADE_STRUCTURE_BRANCH_TEMPLATE } from './eventTradeOutput'
import type { EventTradeProfile } from './eventTradeProfiles'

export const EVENT_TRADE_SNAPSHOT_METRICS = Object.freeze({
  eventTitle: 'event-trade-event-title',
  eventType: 'event-trade-event-type',
  eventConfirmation: 'event-trade-event-confirmation',
  eventConfirmedAt: 'event-trade-event-confirmed-at',
  eventSourceKind: 'event-trade-event-source-kind',
  eventFact: 'event-trade-event-fact',
  eventInterpretation: 'event-trade-event-interpretation',
  eventScheduledAt: 'event-trade-event-scheduled-at',
  releaseKey: 'event-trade-release-key',
  actual: 'event-trade-primary-actual',
  consensus: 'event-trade-primary-consensus',
  previous: 'event-trade-primary-previous',
  threshold: 'event-trade-threshold',
  fomcBucket: 'event-trade-fomc-bucket',
  structureRule: 'event-trade-structure-rule',
  structurePhase: 'event-trade-structure-phase',
  structureWindowStart: 'event-trade-structure-window-start',
  structureWindowEnd: 'event-trade-structure-window-end',
  structureImpact: 'event-trade-structure-impact'
} as const)

export const EVENT_TRADE_SNAPSHOT_CAVEATS = Object.freeze({
  eventKeyMissing: 'event-trade-event-key-missing',
  handoffMissing: 'event-trade-handoff-missing',
  handoffUnavailable: 'event-trade-handoff-unavailable',
  releaseMissing: 'event-trade-release-missing',
  releaseUnavailable: 'event-trade-release-unavailable',
  levelsUnavailable: 'event-trade-levels-unavailable',
  structureWindowMissing: 'event-trade-structure-window-missing'
})

export type EventTradeSnapshotSources = Readonly<{
  queryMonkeyHandoffEvents?: (input?: Readonly<{ limit?: number; asOf?: string }>) => Promise<MonkeyHandoffReadPage>
  queryMacroReleases?: (input: MacroReleaseQuery) => Promise<MacroReleaseReadResult>
  queryCrossAssetSnapshot: (input: Readonly<{ range: CrossAssetRange; asOf: string; knowledgeAt: string }>) => Promise<CrossAssetSnapshot | undefined>
  queryUsEquityQuote?: (symbol: string) => Promise<EquityQuoteResult | undefined>
}>

export type EventTradeSnapshotInput = Readonly<{
  profile: EventTradeProfile
  triggerEventKey?: string | null
  asOf: string
  sources: EventTradeSnapshotSources
}>

export type EventTradeSnapshotAddition = Readonly<{
  facts: readonly AgentFact<AnalysisDomain>[]
  evidenceRefs: readonly AgentEvidenceRef[]
  caveats: readonly string[]
}>

function hashIdentity(value: unknown): string {
  let serialized = ''
  try { serialized = JSON.stringify(value) } catch { serialized = 'unavailable' }
  let hash = 2166136261
  for (let index = 0; index < serialized.length; index += 1) {
    hash = Math.imul(hash ^ serialized.charCodeAt(index), 16777619)
  }
  return (hash >>> 0).toString(16).padStart(8, '0')
}

function isCryptoInstrument(symbol: string): symbol is 'btc' | 'eth' {
  return symbol === 'btc' || symbol === 'eth'
}

function instrumentOfHandoff(symbol: string, kind: 'crypto' | 'equity'): string | undefined {
  const trimmed = symbol.trim()
  if (kind === 'crypto') {
    const lower = trimmed.toLowerCase()
    return isCryptoInstrument(lower) ? lower : undefined
  }
  return (usEquitySymbols as readonly string[]).includes(trimmed) ? trimmed : undefined
}

const SCHEDULED_POOL: readonly string[] = Object.freeze(['btc', 'eth', ...usEquitySymbols])

function stateTextOf(value:
  | Readonly<{ state: 'present'; value: string }>
  | Readonly<{ state: 'missing' }>
  | Readonly<{ state: 'unavailable'; reason: string }>): string {
  if (value.state === 'present') return value.value
  if (value.state === 'missing') return 'missing'
  return `unavailable:${value.reason}`
}

export async function buildEventTradeSnapshotAddition(input: EventTradeSnapshotInput): Promise<EventTradeSnapshotAddition> {
  const facts: AgentFact<AnalysisDomain>[] = []
  const evidenceRefs: AgentEvidenceRef[] = []
  const caveats: string[] = []
  const asOf = input.asOf
  const eventKey = input.triggerEventKey?.trim() ?? ''
  const pushFact = (
    metric: string,
    subject: string,
    value: string | number | null,
    unit: string | null,
    evidenceRefId: string,
    observedAt: string | null
  ): void => {
    const entry = fact<AnalysisDomain>('macro', subject, metric, value, unit, 'event-trade', observedAt, asOf, 'comparable', eventKey, { identityFromEventOnly: true })
    facts.push({ ...entry, evidenceRefId })
  }
  const pushEvidence = (evidenceRefId: string, inputEvidence: Readonly<{
    sourceId: string; sourceLabel: string; itemId: string | null; occurredAt: string | null; publishedAt: string | null;
    detectedAt: string | null; excerpt: unknown
  }>): void => {
    if (evidenceRefs.some(ref => ref.evidenceRefId === evidenceRefId)) return
    evidenceRefs.push({
      evidenceRefId,
      sourceId: inputEvidence.sourceId,
      sourceLabel: inputEvidence.sourceLabel,
      itemId: inputEvidence.itemId,
      occurredAt: inputEvidence.occurredAt,
      publishedAt: inputEvidence.publishedAt,
      detectedAt: inputEvidence.detectedAt,
      computedAt: asOf,
      visibleAt: asOf,
      excerptHash: `event-trade-${hashIdentity(inputEvidence.excerpt)}`
    } as AgentEvidenceRef)
  }

  let eligibleInstruments: readonly string[] = []
  let eventEvidenceRefId: string | undefined

  if (eventKey.startsWith('monkey:')) {
    let handoff: EventHandoffRecord | undefined
    if (input.sources.queryMonkeyHandoffEvents === undefined) {
      caveats.push(EVENT_TRADE_SNAPSHOT_CAVEATS.handoffUnavailable)
    } else {
      try {
        const page = await input.sources.queryMonkeyHandoffEvents({ limit: 200, asOf })
        handoff = page.items.find((item): item is EventHandoffRecord => item.handoffKind === 'event' && item.eventKey === eventKey)
      } catch {
        caveats.push(EVENT_TRADE_SNAPSHOT_CAVEATS.handoffUnavailable)
      }
      if (handoff === undefined && !caveats.includes(EVENT_TRADE_SNAPSHOT_CAVEATS.handoffUnavailable)) {
        caveats.push(EVENT_TRADE_SNAPSHOT_CAVEATS.handoffMissing)
      }
    }
    if (handoff !== undefined) {
      eventEvidenceRefId = `event-trade-handoff:${handoff.handoffId}`
      pushEvidence(eventEvidenceRefId, {
        sourceId: 'intelligence', sourceLabel: '申猴交接', itemId: handoff.handoffId,
        occurredAt: handoff.confirmedAt ?? handoff.updatedAt, publishedAt: handoff.updatedAt,
        detectedAt: handoff.firstSeenAt, excerpt: { handoffId: handoff.handoffId, eventKey: handoff.eventKey, title: handoff.title }
      })
      pushFact(EVENT_TRADE_SNAPSHOT_METRICS.eventTitle, 'event', handoff.title, null, eventEvidenceRefId, handoff.confirmedAt ?? handoff.updatedAt)
      pushFact(EVENT_TRADE_SNAPSHOT_METRICS.eventType, 'event', handoff.type, null, eventEvidenceRefId, handoff.confirmedAt ?? handoff.updatedAt)
      pushFact(EVENT_TRADE_SNAPSHOT_METRICS.eventConfirmation, 'event', handoff.confirmation, null, eventEvidenceRefId, handoff.confirmedAt ?? handoff.updatedAt)
      if (handoff.confirmedAt !== null) {
        pushFact(EVENT_TRADE_SNAPSHOT_METRICS.eventConfirmedAt, 'event', handoff.confirmedAt, 'time', eventEvidenceRefId, handoff.confirmedAt)
      }
      if (handoff.fact !== undefined) {
        pushFact(EVENT_TRADE_SNAPSHOT_METRICS.eventFact, 'event', handoff.fact, null, eventEvidenceRefId, handoff.updatedAt)
      }
      if (handoff.interpretationSummary !== undefined) {
        pushFact(EVENT_TRADE_SNAPSHOT_METRICS.eventInterpretation, '申猴判读', handoff.interpretationSummary, null, eventEvidenceRefId, handoff.updatedAt)
      }
      eligibleInstruments = handoff.affectedInstruments
        .map(item => instrumentOfHandoff(item.symbol, item.kind))
        .filter((instrument): instrument is string => instrument !== undefined)
    }
  } else if (eventKey.startsWith('bull:')) {
    const releaseKey = eventKey.slice('bull:'.length)
    let row: MacroReleaseRow | undefined
    if (input.sources.queryMacroReleases === undefined) {
      caveats.push(EVENT_TRADE_SNAPSHOT_CAVEATS.releaseUnavailable)
    } else {
      try {
        const from = new Date(Date.parse(asOf) - 2 * 86_400_000).toISOString()
        /**
         * 预案是持续刷新的：日期型（只有 scheduledDate、待排时刻）事件在 60 天内就可能先出预案，
         * 所以 plan 档要把发布行查询窗拉到覆盖 60 天提前量；conclusion / expiry-review 维持原窗。
         */
        const lookaheadDays = input.profile.kind === 'plan' ? 65 : 10
        const to = new Date(Date.parse(asOf) + lookaheadDays * 86_400_000).toISOString()
        const result = await input.sources.queryMacroReleases({ from, to, asOf, locale: 'zh' })
        row = result.state === 'available' ? result.releases.find(candidate => candidate.releaseKey === releaseKey) : undefined
        if (result.state !== 'available') caveats.push(EVENT_TRADE_SNAPSHOT_CAVEATS.releaseUnavailable)
        else if (row === undefined) caveats.push(EVENT_TRADE_SNAPSHOT_CAVEATS.releaseMissing)
      } catch {
        caveats.push(EVENT_TRADE_SNAPSHOT_CAVEATS.releaseUnavailable)
      }
    }
    if (row !== undefined) {
      eventEvidenceRefId = `macro-calendar:${row.sourceFeedId ?? 'event-watch'}:${row.releaseKey}`
      const observedAt = row.publishedAt.state === 'present' ? row.publishedAt.value : row.scheduledAt ?? row.scheduledDate ?? row.asOf
      pushEvidence(eventEvidenceRefId, {
        sourceId: row.sourceFeedId ?? 'event-watch', sourceLabel: '丑牛日历', itemId: row.releaseKey,
        occurredAt: observedAt ?? row.asOf, publishedAt: row.publishedAt.state === 'present' ? row.publishedAt.value : null,
        detectedAt: row.sourceObservedAt, excerpt: { releaseKey: row.releaseKey, title: row.title }
      })
      pushFact(EVENT_TRADE_SNAPSHOT_METRICS.eventTitle, 'event', row.title, null, eventEvidenceRefId, observedAt)
      pushFact(EVENT_TRADE_SNAPSHOT_METRICS.releaseKey, 'event', row.releaseKey, null, eventEvidenceRefId, observedAt)
      if (row.scheduledAt !== undefined) {
        pushFact(EVENT_TRADE_SNAPSHOT_METRICS.eventScheduledAt, 'event', row.scheduledAt, 'time', eventEvidenceRefId, observedAt)
      } else if (row.scheduledDate !== undefined) {
        pushFact(EVENT_TRADE_SNAPSHOT_METRICS.eventScheduledAt, 'event', row.scheduledDate, 'date', eventEvidenceRefId, observedAt)
      }
      pushFact(EVENT_TRADE_SNAPSHOT_METRICS.actual, 'event', stateTextOf(row.primaryMeasure.actual), null, eventEvidenceRefId, observedAt)
      pushFact(EVENT_TRADE_SNAPSHOT_METRICS.consensus, 'event', stateTextOf(row.primaryMeasure.consensus), null, eventEvidenceRefId, observedAt)
      pushFact(EVENT_TRADE_SNAPSHOT_METRICS.previous, 'event', stateTextOf(row.primaryMeasure.previous), null, eventEvidenceRefId, observedAt)
      if (row.threshold !== null) {
        pushFact(EVENT_TRADE_SNAPSHOT_METRICS.threshold, 'event', `${row.threshold.kind}:${row.threshold.value}`, null, eventEvidenceRefId, observedAt)
      }
      if (row.fomcDecision?.state === 'present') {
        pushFact(EVENT_TRADE_SNAPSHOT_METRICS.fomcBucket, 'event', row.fomcDecision.bucket, null, eventEvidenceRefId, observedAt)
      }
      const templateEvidence = observedAt ?? asOf
      for (const entry of row.branchTemplate) {
        pushFact(EVENT_TRADE_SNAPSHOT_FACT_METRICS.branchTemplate, entry.match, entry.tone, null, eventEvidenceRefId, templateEvidence)
      }
      eligibleInstruments = SCHEDULED_POOL
    } else {
      eligibleInstruments = SCHEDULED_POOL
    }
  } else if (eventKey.startsWith('structure:')) {
    const window = structureWindowReminders(Date.parse(asOf)).find((candidate) => candidate.eventKey === eventKey)
    if (window === undefined) {
      caveats.push(EVENT_TRADE_SNAPSHOT_CAVEATS.structureWindowMissing)
    } else {
      eventEvidenceRefId = `event-trade-structure:${window.eventKey}`
      pushEvidence(eventEvidenceRefId, {
        sourceId: 'event-watch', sourceLabel: '结构日日程', itemId: window.eventKey,
        occurredAt: window.windowStart, publishedAt: null, detectedAt: asOf,
        excerpt: {
          eventKey: window.eventKey, title: window.title, phase: window.phase,
          windowStart: window.windowStart, windowEnd: window.windowEnd, impact: window.impact
        }
      })
      pushFact(EVENT_TRADE_SNAPSHOT_METRICS.eventTitle, 'event', `${window.title} · ${window.phaseLabel}`, null, eventEvidenceRefId, window.windowStart)
      pushFact(EVENT_TRADE_SNAPSHOT_METRICS.structureRule, 'event', window.ruleId, null, eventEvidenceRefId, window.windowStart)
      pushFact(EVENT_TRADE_SNAPSHOT_METRICS.structurePhase, 'event', window.phase, null, eventEvidenceRefId, window.windowStart)
      pushFact(EVENT_TRADE_SNAPSHOT_METRICS.structureWindowStart, 'event', window.windowStart, 'time', eventEvidenceRefId, window.windowStart)
      pushFact(EVENT_TRADE_SNAPSHOT_METRICS.structureWindowEnd, 'event', window.windowEnd, 'time', eventEvidenceRefId, window.windowStart)
      pushFact(EVENT_TRADE_SNAPSHOT_METRICS.structureImpact, 'event', window.impact, null, eventEvidenceRefId, window.windowStart)
      for (const entry of EVENT_TRADE_STRUCTURE_BRANCH_TEMPLATE) {
        pushFact(EVENT_TRADE_SNAPSHOT_FACT_METRICS.branchTemplate, entry.match, entry.tone, null, eventEvidenceRefId, window.windowStart)
      }
    }
    // 结构日只让模型在美股池里写受影响标的；不给 BTC/ETH 直接挂方向（用户 2026-12-26 定）。
    eligibleInstruments = [...usEquitySymbols]
  } else {
    caveats.push(EVENT_TRADE_SNAPSHOT_CAVEATS.eventKeyMissing)
    eligibleInstruments = SCHEDULED_POOL
  }

  const contextEvidenceRefId = eventEvidenceRefId ?? `event-trade:context:${eventKey || asOf}`
  if (eventEvidenceRefId === undefined) {
    pushEvidence(contextEvidenceRefId, {
      sourceId: 'event-trade', sourceLabel: '辰龙快照', itemId: null, occurredAt: asOf, publishedAt: null,
      detectedAt: null, excerpt: { eventKey, asOf }
    })
  }
  const seenInstruments = new Set<string>()
  for (const instrument of eligibleInstruments) {
    if (seenInstruments.has(instrument)) continue
    seenInstruments.add(instrument)
    pushFact(EVENT_TRADE_SNAPSHOT_FACT_METRICS.eligibleInstrument, instrument,
      isCryptoInstrument(instrument) ? 'crypto' : 'us-equity', null, contextEvidenceRefId, asOf)
  }

  if (input.profile.kind !== 'review') {
    const marketEvidenceRefId = `event-trade-market:${asOf}`
    let marketEvidenceAdded = false
    const addLevel = (instrument: string, levelRef: string, price: number): void => {
      if (!Number.isFinite(price) || price <= 0) return
      if (!marketEvidenceAdded) {
        pushEvidence(marketEvidenceRefId, {
          sourceId: 'market-watch', sourceLabel: '子鼠 · 跨资产', itemId: null, occurredAt: asOf, publishedAt: null,
          detectedAt: null, excerpt: { asOf, eventKey }
        })
        marketEvidenceAdded = true
      }
      pushFact(EVENT_TRADE_SNAPSHOT_FACT_METRICS.level, `${instrument}:${levelRef}`, price, null, marketEvidenceRefId, asOf)
    }
    const readSnapshot = async (range: CrossAssetRange): Promise<CrossAssetSnapshot | undefined> => {
      try {
        return await input.sources.queryCrossAssetSnapshot({ range, asOf, knowledgeAt: asOf })
      } catch {
        return undefined
      }
    }
    const snapshot24h = await readSnapshot('24h')
    const snapshot7d = await readSnapshot('7d')
    if (snapshot24h === undefined) caveats.push(EVENT_TRADE_SNAPSHOT_CAVEATS.levelsUnavailable)
    for (const crypto of ['btc', 'eth'] as const) {
      const lastClose = (snapshot: CrossAssetSnapshot | undefined): number | undefined => {
        const close = snapshot?.lastClosed?.[crypto]?.close
        return close === undefined ? undefined : Number(close)
      }
      const start = lastClose(snapshot24h)
      if (start !== undefined) addLevel(crypto, 'start-price', start)
      const high24 = snapshot24h?.extremes?.[crypto]?.high
      const low24 = snapshot24h?.extremes?.[crypto]?.low
      if (high24 !== undefined) addLevel(crypto, '24h-high', high24)
      if (low24 !== undefined) addLevel(crypto, '24h-low', low24)
      const high7 = snapshot7d?.extremes?.[crypto]?.high
      const low7 = snapshot7d?.extremes?.[crypto]?.low
      if (high7 !== undefined) addLevel(crypto, '7d-high', high7)
      if (low7 !== undefined) addLevel(crypto, '7d-low', low7)
    }
    if (input.sources.queryUsEquityQuote !== undefined) {
      for (const symbol of usEquitySymbols) {
        if (!seenInstruments.has(symbol)) continue
        try {
          const result = await input.sources.queryUsEquityQuote(symbol)
          const price = result?.quote?.price
          if (typeof price === 'number') addLevel(symbol, 'start-price', price)
        } catch {
          // 报价拿不到就不提供该档位（这只标的只写读数类条件或无动作）
        }
      }
    }
  }

  return { facts, evidenceRefs, caveats }
}
