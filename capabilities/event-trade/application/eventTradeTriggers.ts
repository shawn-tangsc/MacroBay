/**
 * 事件交易 · 触发相位扫描与结论发布（辰龙技术契约 §1 / §9.8 B5，2026-12-24）。
 *
 * 每拍（`event-trade.workSweep` 作业，60s）：
 * 1. 找到点相位并幂等入队分析运行（`requestGroupCorrection` + 触发键 `event-trade.plan` /
 *    `.conclusion` / `.expiry-review`）：
 *    - 日程宏观（只吃丑牛 `eligibility.eligible = true`）：T−6h 预案（仅 scheduledAt 有值）、
 *      发布后 +15m 结论（publishedAt 有值）、结论 +60m 到期复盘；
 *    - 申猴确认事件（store `status = triggered`）：触发即结论、结论 +60m 到期复盘。
 * 2. 扫已发布结论（`eventTradeCall` 顶层扩展键）：`verdict = 'act'` 时调用
 *    `publishEventTradeRevisions` 冻结成不可变判断记录（初始幂等）。
 * 入队走平台分析运行时（`currentPlatformAnalysisRuntime`，平台装配在能力 configure 之后登记）；
 * 未装配 / 读口不可用 → `unavailable`，下一拍重试，不造数据。
 */
import { currentPlatformAnalysisRuntime } from '@platform/desktop/main/analysisRuntimeAssembly'

import type { EventTradeInstrument } from '../contracts/assetConfig'
import {
  EVENT_TRADE_TRIGGER_KEY_BY_PHASE,
  type EventTradePhase,
  type EventTradePhaseRun
} from '../contracts/eventTradePhases'
import { queryMacroReleases } from './macroReleases'
import { publishEventTradeRevisions, type EventTradeCallDraftItem } from './publishEventTrade'
import { configuredEventTradeStore } from './readModels'

export type EventTradeWorkRequest = Readonly<{
  eventKey: string
  eventName: string
  phase: EventTradePhase
  triggerKey: string
  eventSourceType: 'scheduled' | 'sudden'
  dueAt: string
  instruments: readonly EventTradeInstrument[]
}>

export type EventTradeTriggerRuntime = Readonly<{
  requestAnalysis: (input: Readonly<{ eventKey: string; eventName: string; phase: EventTradePhase; triggerKey: string; now: string }>) => Promise<'queued' | 'unavailable'>
  listConclusions?: () => readonly Readonly<{ analysisRunId: string; summaryRef: string | null }>[]
  getSummary?: (id: string) => unknown
  getRun?: (id: string) => unknown
  getEventGroup?: (id: string) => unknown
}>

const HOUR = 60 * 60_000
const MINUTE = 60_000
const PLAN_LEAD_MS = 6 * HOUR
const CONCLUSION_OFFSET_MS = 15 * MINUTE
const WINDOW_MS = 60 * MINUTE

type PlatformRuntimeLike = Readonly<{
  requestGroupCorrection?: (eventGroupId: string, triggerKey?: string) => Promise<{ eventGroupId: string; queued: true }>
  repository?: Readonly<{
    getEventGroup?: (id: string) => unknown
    appendEventGroup?: (group: unknown) => void
    listConclusions?: (input?: Readonly<{ limit?: number }>) => readonly Readonly<{ analysisRunId: string; summaryRef: string | null }>[]
    getSummary?: (id: string) => unknown
    getRun?: (id: string) => unknown
  }>
}>

function eventGroupOf(eventKey: string, now: string): Record<string, unknown> {
  const due = new Date(Date.parse(now) + 24 * HOUR).toISOString()
  return {
    id: `event-trade:${eventKey}`,
    schemaVersion: 1,
    status: 'open',
    groupType: 'macro',
    mergeKey: `event-trade|${eventKey}`,
    firstObservedAt: now,
    lastObservedAt: now,
    reviewDeadlineAt: due,
    eventRefs: [eventKey],
    triggerCount: 0,
    reviewCount: 0,
    currentSummaryId: null,
    supersededByGroupId: null,
    revision: 1,
    createdAt: now,
    updatedAt: now
  }
}

/** 平台分析运行时适配（触发入队 + 结论读取）。未装配回 undefined。 */
export function platformTriggerRuntime(): EventTradeTriggerRuntime | undefined {
  const handle = currentPlatformAnalysisRuntime<PlatformRuntimeLike>()
  const runtime = handle?.runtime
  if (runtime === undefined || typeof runtime.requestGroupCorrection !== 'function') return undefined
  const repository = runtime.repository
  if (repository?.getEventGroup === undefined || repository.appendEventGroup === undefined) return undefined
  return Object.freeze({
    async requestAnalysis({ eventKey, triggerKey, now }: Readonly<{ eventKey: string; eventName: string; phase: EventTradePhase; triggerKey: string; now: string }>): Promise<'queued' | 'unavailable'> {
      try {
        const groupId = `event-trade:${eventKey}`
        if (repository.getEventGroup!(groupId) === undefined) {
          repository.appendEventGroup!(eventGroupOf(eventKey, now))
        }
        await runtime.requestGroupCorrection!(groupId, triggerKey)
        return 'queued'
      } catch {
        return 'unavailable'
      }
    },
    listConclusions: () => repository.listConclusions?.({ limit: 50 }) ?? [],
    ...(repository.getSummary === undefined ? {} : { getSummary: repository.getSummary }),
    ...(repository.getRun === undefined ? {} : { getRun: repository.getRun }),
    ...(repository.getEventGroup === undefined ? {} : { getEventGroup: repository.getEventGroup })
  })
}

function isCanonicalUtc(value: unknown): value is string {
  return typeof value === 'string' && Number.isFinite(Date.parse(value))
}

function inWindow(nowMs: number, dueMs: number, endMs: number): boolean {
  return nowMs >= dueMs && nowMs < endMs
}

/** 别名事件（monkey:）是否已出过结论（相位请求或已发布 revision）：是则日程不再重复出结论。 */
function aliasedEventAlreadyConcluded(
  store: NonNullable<ReturnType<typeof configuredEventTradeStore>>,
  aliases: readonly Readonly<{ aliasKey: string; canonicalEventKey: string }>[],
  canonicalEventKey: string
): boolean {
  const relevant = aliases.filter((alias) => alias.canonicalEventKey === canonicalEventKey)
  if (relevant.length === 0) return false
  const revisions = store.readRevisions() ?? []
  return relevant.some((alias) => store.getPhaseRun(alias.aliasKey, 'conclusion') !== undefined
    || revisions.some((revision) => revision.recordId.startsWith(`zodiac-dragon:${alias.aliasKey}:`)))
}

/** 找当前到点且尚未请求过的相位（不写库，只读）。 */
export async function listDueEventTradeWork(now: string): Promise<readonly EventTradeWorkRequest[]> {
  const store = configuredEventTradeStore()
  const nowMs = Date.parse(now)
  if (store === undefined || !Number.isFinite(nowMs)) return []
  const requests: EventTradeWorkRequest[] = []
  const seen = new Set<string>()
  const push = (request: EventTradeWorkRequest): void => {
    const key = `${request.eventKey}:${request.phase}`
    if (seen.has(key) || store.getPhaseRun(request.eventKey, request.phase) !== undefined) return
    seen.add(key)
    requests.push(request)
  }

  // 申猴确认事件：触发即结论，结论 +60m 到期复盘。
  // 已归并到丑牛日程（别名映射到 bull: 或有 mergedInto）的不走突发相位，由日程相位只跑一次。
  const aliases = store.listEventKeyAliases() ?? []
  const works = store.listEventWorks() ?? []
  for (const work of works) {
    if (work.kind !== 'event' || work.status !== 'triggered' || work.triggeredAt === undefined) continue
    if (work.mergedInto !== undefined || !work.eventKey.startsWith('monkey:')) continue
    if (aliases.some((alias) => alias.aliasKey === work.eventKey)) continue
    if (store.getEventKeyAlias(work.eventKey) !== undefined) continue
    const triggerMs = Date.parse(work.triggeredAt)
    if (!Number.isFinite(triggerMs)) continue
    const eventSourceType = 'sudden' as const
    if (inWindow(nowMs, triggerMs, triggerMs + WINDOW_MS)) {
      push({ eventKey: work.eventKey, eventName: work.title, phase: 'conclusion', triggerKey: EVENT_TRADE_TRIGGER_KEY_BY_PHASE.conclusion, eventSourceType, dueAt: work.triggeredAt, instruments: work.eligibleInstruments })
    }
    if (inWindow(nowMs, triggerMs + WINDOW_MS, triggerMs + WINDOW_MS + 24 * HOUR)) {
      push({ eventKey: work.eventKey, eventName: work.title, phase: 'expiry-review', triggerKey: EVENT_TRADE_TRIGGER_KEY_BY_PHASE['expiry-review'], eventSourceType, dueAt: new Date(triggerMs + WINDOW_MS).toISOString(), instruments: work.eligibleInstruments })
    }
  }

  // 日程宏观：只吃丑牛 eligible = true；T−6h 预案、发布 +15m 结论、结论 +60m 到期复盘。
  const from = new Date(nowMs - 24 * HOUR).toISOString()
  const to = new Date(nowMs + 7 * 24 * HOUR).toISOString()
  const releases = await queryMacroReleases({ from, to, asOf: now })
  if (releases.state === 'available') {
    for (const row of releases.releases) {
      if (!row.eligibility.eligible) continue
      const eventKey = `bull:${row.releaseKey}`
      // 同一事件已由申猴别名跑出过结论（历史突发结论）：日程相位不再重复出新结论。
      if (aliasedEventAlreadyConcluded(store, aliases, eventKey)) continue
      const eventName = row.title
      const instruments: readonly EventTradeInstrument[] = ['btc', 'eth', 'QQQ', 'SPY']
      if (row.scheduledAt !== undefined) {
        const scheduledMs = Date.parse(row.scheduledAt)
        if (Number.isFinite(scheduledMs) && nowMs < scheduledMs && nowMs >= scheduledMs - PLAN_LEAD_MS) {
          push({ eventKey, eventName, phase: 'plan', triggerKey: EVENT_TRADE_TRIGGER_KEY_BY_PHASE.plan, eventSourceType: 'scheduled', dueAt: new Date(scheduledMs - PLAN_LEAD_MS).toISOString(), instruments })
        }
      }
      if (row.publishedAt.state === 'present') {
        const publishedMs = Date.parse(row.publishedAt.value)
        if (!Number.isFinite(publishedMs)) continue
        const conclusionMs = publishedMs + CONCLUSION_OFFSET_MS
        if (inWindow(nowMs, conclusionMs, conclusionMs + WINDOW_MS)) {
          push({ eventKey, eventName, phase: 'conclusion', triggerKey: EVENT_TRADE_TRIGGER_KEY_BY_PHASE.conclusion, eventSourceType: 'scheduled', dueAt: new Date(conclusionMs).toISOString(), instruments })
        }
        const expiryMs = conclusionMs + WINDOW_MS
        if (inWindow(nowMs, expiryMs, expiryMs + 24 * HOUR)) {
          push({ eventKey, eventName, phase: 'expiry-review', triggerKey: EVENT_TRADE_TRIGGER_KEY_BY_PHASE['expiry-review'], eventSourceType: 'scheduled', dueAt: new Date(expiryMs).toISOString(), instruments })
        }
      }
    }
  }
  return Object.freeze(requests)
}

export type EventTradeWorkSweepResult = Readonly<{
  state: 'completed' | 'unavailable'
  requests: readonly EventTradeWorkRequest[]
  queued: number
  reason?: string
}>

/** 扫描到点相位并入队；同一 (eventKey, phase) 只入队一次（成功才写 requested）。 */
export async function runEventTradeWorkSweep(input: Readonly<{ now: string; runtime?: EventTradeTriggerRuntime }> = { now: new Date().toISOString() }): Promise<EventTradeWorkSweepResult> {
  const store = configuredEventTradeStore()
  if (store === undefined) return { state: 'unavailable', requests: [], queued: 0, reason: 'not-wired' }
  const requests = await listDueEventTradeWork(input.now)
  if (requests.length === 0) return { state: 'completed', requests, queued: 0 }
  const runtime = input.runtime ?? platformTriggerRuntime()
  if (runtime === undefined) return { state: 'unavailable', requests, queued: 0, reason: 'analysis-runtime-unavailable' }
  let queued = 0
  for (const request of requests) {
    const outcome = await runtime.requestAnalysis({ eventKey: request.eventKey, eventName: request.eventName, phase: request.phase, triggerKey: request.triggerKey, now: input.now })
    if (outcome === 'queued') {
      const run: EventTradePhaseRun = Object.freeze({
        eventKey: request.eventKey, phase: request.phase, requestedAt: input.now, status: 'requested', eventName: request.eventName
      })
      store.recordPhaseRun(run)
      queued += 1
    }
  }
  return { state: 'completed', requests, queued }
}

type CallLike = Readonly<{
  instrument?: unknown
  action?: unknown
  allocation?: unknown
  horizon?: unknown
  stop?: unknown
  directionProbability?: unknown
  directionProbabilityBasis?: unknown
  confidence?: unknown
  confidenceBasis?: unknown
  basis?: unknown
  evidenceRefIds?: unknown
}>

/**
 * 结论摘要里的 call 原样送进发布路径（不改写 / 不提前丢弃）：形状不合或标的池外的 call 由发布路径
 * 写一条「判断要做、执行不了」留痕（§10.2），不得在这里静默消失。
 */
function asPublishCall(value: unknown): EventTradeCallDraftItem | undefined {
  if (value === null || typeof value !== 'object') return undefined
  const call = value as CallLike
  if (typeof call.instrument !== 'string' || call.instrument.length === 0) return undefined
  const stop = Array.isArray(call.stop) ? call.stop : []
  const evidenceRefIds = Array.isArray(call.evidenceRefIds) ? call.evidenceRefIds.filter((id): id is string => typeof id === 'string') : []
  return Object.freeze({
    instrument: call.instrument as EventTradeInstrument,
    action: call.action as EventTradeCallDraftItem['action'],
    allocation: call.allocation as EventTradeCallDraftItem['allocation'],
    horizon: '60m',
    stop: stop as EventTradeCallDraftItem['stop'],
    directionProbability: typeof call.directionProbability === 'number' ? call.directionProbability : Number.NaN,
    directionProbabilityBasis: typeof call.directionProbabilityBasis === 'string' ? call.directionProbabilityBasis : '',
    confidence: call.confidence as EventTradeCallDraftItem['confidence'],
    confidenceBasis: typeof call.confidenceBasis === 'string' ? call.confidenceBasis : '',
    basis: typeof call.basis === 'string' ? call.basis : '',
    evidenceRefIds
  })
}

export type PublishConclusionsResult = Readonly<{
  state: 'completed' | 'unavailable'
  published: number
  skipped: number
  reason?: string
}>

/**
 * 已完成的 `event-trade.conclusion` 运行 → 发布判断记录（只取 verdict = 'act' 的 calls）。
 * 初始幂等：同一 eventKey 的已落记录不会重复写（publishEventTradeRevisions 初始模式回 existing）。
 */
export async function publishCompletedEventTradeConclusions(input: Readonly<{ now: string; runtime?: EventTradeTriggerRuntime }> = { now: new Date().toISOString() }): Promise<PublishConclusionsResult> {
  const store = configuredEventTradeStore()
  if (store === undefined) return { state: 'unavailable', published: 0, skipped: 0, reason: 'not-wired' }
  const runtime = input.runtime ?? platformTriggerRuntime()
  if (runtime === undefined || runtime.listConclusions === undefined || runtime.getSummary === undefined || runtime.getRun === undefined) {
    return { state: 'unavailable', published: 0, skipped: 0, reason: 'analysis-runtime-unavailable' }
  }
  let published = 0
  let skipped = 0
  for (const entry of runtime.listConclusions()) {
    const run = runtime.getRun(entry.analysisRunId) as Readonly<{ id?: string; status?: string; triggerKey?: string; triggerEventKey?: string | null; eventGroupId?: string; snapshotId?: string; snapshotHash?: string; completedAt?: string | null }> | undefined
    if (run === undefined || run.status !== 'succeeded' || run.triggerKey !== EVENT_TRADE_TRIGGER_KEY_BY_PHASE.conclusion) continue
    if (entry.summaryRef === null) continue
    const summary = runtime.getSummary(entry.summaryRef) as Readonly<{ eventTradeCall?: unknown; eventTradePlan?: unknown; eventTradeReview?: unknown }> | undefined
    if (summary === undefined || summary.eventTradeCall === undefined) continue
    const call = summary.eventTradeCall as Readonly<{ verdict?: unknown; calls?: unknown; why?: unknown }>
    if (call.verdict !== 'act' || !Array.isArray(call.calls)) { skipped += 1; continue }
    const calls = call.calls.map(asPublishCall).filter((item): item is EventTradeCallDraftItem => item !== undefined)
    if (calls.length === 0) { skipped += 1; continue }
    const eventGroup = run.eventGroupId === undefined ? undefined : runtime.getEventGroup?.(run.eventGroupId) as Readonly<{ eventRefs?: readonly string[] }> | undefined
    const eventKey = run.triggerEventKey ?? eventGroup?.eventRefs?.[0]
    if (eventKey === undefined || run.snapshotId === undefined || run.snapshotHash === undefined) { skipped += 1; continue }
    const phaseRun = store.getPhaseRun(eventKey, 'conclusion')
    const eventName = phaseRun?.eventName ?? store.getEventWork(eventKey)?.title ?? eventKey
    const publishedAt = typeof run.completedAt === 'string' && isCanonicalUtc(run.completedAt) ? run.completedAt : input.now
    const result = await publishEventTradeRevisions({
      eventKey,
      eventName,
      eventSourceType: eventKey.startsWith('monkey:') ? 'sudden' : 'scheduled',
      publishedAt,
      dataCutoff: publishedAt,
      runId: run.id ?? entry.analysisRunId,
      snapshot: { id: run.snapshotId, sha256: run.snapshotHash },
      why: typeof call.why === 'string' ? call.why : '',
      calls,
      attemptKey: run.id ?? entry.analysisRunId
    })
    if (result.state === 'completed') {
      published += result.outcomes.filter((outcome) => outcome.state === 'published').length
    } else {
      skipped += 1
    }
  }
  return { state: 'completed', published, skipped }
}
