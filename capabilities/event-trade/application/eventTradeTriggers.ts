/**
 * 事件交易 · 触发相位扫描与结论发布（辰龙技术契约 §1 / §9.8 B5，2026-12-24）。
 *
 * 每拍（`event-trade.workSweep` 作业，60s）：
 * 1. 找到点相位并幂等入队分析运行（`requestGroupCorrection` + 触发键 `event-trade.plan` /
 *    `.conclusion` / `.expiry-review`）：
 *    - 日程宏观（只吃丑牛 `eligibility.eligible = true`：一级 12 码 + FOMC，以及辰龙范围内的重点二级）：
 *      · **预案持续刷新**（用户 2026-12-25）：同一事件可多次出预案，每次新结果覆盖最新版；
 *        精确时刻（scheduledAt）从发布前 14 天开始，按剩余时间分档 24h→6h→1h 刷新；
 *        只有日期（scheduledDate，待排时刻）从 60 天内开始：7 天内每天一次、更远每周一次；
 *        发布后不再出预案；
 *      · 发布后 +15m 结论、结论 +60m 到期复盘（各一次，不变）；
 *    - 申猴确认事件（store `status = triggered`）：触发即结论、结论 +60m 到期复盘（不变）。
 * 2. 扫已发布结论（`eventTradeCall`）与预案（`eventTradePlan`），分别冻结 revision / 覆盖最新预案。
 * 入队走平台分析运行时（`currentPlatformAnalysisRuntime`，平台装配在能力 configure 之后登记）；
 * 同一事件组已有在跑分析时当拍跳过（不把单飞的空排队记成已请求）；未装配 / 读口不可用 →
 * `unavailable`，下一拍重试，不造数据。
 */
import { currentPlatformAnalysisRuntime } from '@platform/desktop/main/analysisRuntimeAssembly'
import { exceedsSurpriseTrigger, structureWindowReminders } from '@capabilities/event-watch/browser'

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
  listRuns?: () => readonly Readonly<{ id?: string; eventGroupId?: string; status?: string; triggerKey?: string }>[]
  getSummary?: (id: string) => unknown
  getRun?: (id: string) => unknown
  getEventGroup?: (id: string) => unknown
}>

const HOUR = 60 * 60_000
const MINUTE = 60_000
const CONCLUSION_OFFSET_MS = 15 * MINUTE
const WINDOW_MS = 60 * MINUTE

/** 辰龙分析档在角色投影里的模块键；event-trade 触发也交给同一个宏观作者。 */
const EVENT_TRADE_ANALYSIS_MODULE_ID = 'ust-rates'
/** 精确时刻事件：预案从发布前 14 天开始，按剩余时间分档刷新。 */
const PLAN_EXACT_LOOKAHEAD_MS = 14 * 24 * HOUR
/** 只有日期、待排时刻的事件：从 60 天内开始刷新。 */
const PLAN_DATE_ONLY_LOOKAHEAD_DAYS = 60
const PLAN_DAY_MS = 24 * HOUR
/** 同一事件两次预案请求的最小间隔：越临近发布越密（不是每拍都跑，也不高频跑）。 */
const PLAN_REFRESH_TIERS: readonly Readonly<{ maxMsAhead: number; everyMs: number }>[] = Object.freeze([
  Object.freeze({ maxMsAhead: 2 * HOUR, everyMs: 60 * MINUTE }),
  Object.freeze({ maxMsAhead: 24 * HOUR, everyMs: 6 * HOUR }),
  Object.freeze({ maxMsAhead: 14 * 24 * HOUR, everyMs: 24 * HOUR })
])
/** 日期型事件：离发布 7 天内每天一次，更远时每周一次。 */
const PLAN_DATE_ONLY_NEAR_DAYS = 7
const PLAN_DATE_ONLY_NEAR_REFRESH_MS = 24 * HOUR
const PLAN_DATE_ONLY_FAR_REFRESH_MS = 7 * 24 * HOUR

/**
 * 平台事件组 id 必须以 `mi-eg-` 开头（`validateEventGroup`）。此前写成 `event-trade:<eventKey>`，
 * 真实 appendEventGroup 会抛 `analysis-event-group-invalid`，被 catch 成 unavailable，永远入不了队。
 */
const EVENT_GROUP_ID_PREFIX = 'mi-eg-event-trade:'

function eventGroupIdOf(eventKey: string): string {
  return `${EVENT_GROUP_ID_PREFIX}${eventKey}`
}

type PlatformRuntimeLike = Readonly<{
  requestGroupCorrection?: (eventGroupId: string, triggerKey?: string, moduleId?: string, retryOfRunId?: string, triggeredEventKey?: string) => Promise<{ eventGroupId: string; queued: true }>
  repository?: Readonly<{
    getEventGroup?: (id: string) => unknown
    appendEventGroup?: (group: unknown) => void
    listConclusions?: (input?: Readonly<{ limit?: number }>) => readonly Readonly<{ analysisRunId: string; summaryRef: string | null }>[]
    listRuns?: () => readonly Readonly<{ id?: string; eventGroupId?: string; status?: string; triggerKey?: string }>[]
    getSummary?: (id: string) => unknown
    getRun?: (id: string) => unknown
  }>
}>

export function eventGroupOf(eventKey: string, now: string): Record<string, unknown> {
  const due = new Date(Date.parse(now) + 24 * HOUR).toISOString()
  return {
    id: eventGroupIdOf(eventKey),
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
        const groupId = eventGroupIdOf(eventKey)
        if (repository.getEventGroup!(groupId) === undefined) {
          repository.appendEventGroup!(eventGroupOf(eventKey, now))
        }
        await runtime.requestGroupCorrection!(groupId, triggerKey, EVENT_TRADE_ANALYSIS_MODULE_ID, undefined, eventKey)
        return 'queued'
      } catch {
        return 'unavailable'
      }
    },
    listConclusions: () => repository.listConclusions?.({ limit: 50 }) ?? [],
    ...(repository.listRuns === undefined ? {} : { listRuns: () => repository.listRuns!() }),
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

/**
 * 这次事件是否真的发布过纸面判断（有可复盘的东西）。到期复盘只在有已发布判断记录时才触发：
 * 结论失败 / pass / 没发布时没有可复盘的纸面记录，不排到期复盘（用户 2026-12-26：都没有可以复盘的东西，复盘个毛线）。
 */
function hasPublishedConclusion(
  store: NonNullable<ReturnType<typeof configuredEventTradeStore>>,
  eventKey: string,
  aliases: readonly Readonly<{ aliasKey: string; canonicalEventKey: string }>[]
): boolean {
  const revisions = store.readRevisions()
  if (revisions === undefined) return false
  const keys = [eventKey, ...aliases.filter((alias) => alias.canonicalEventKey === eventKey).map((alias) => alias.aliasKey)]
  return revisions.some((revision) => keys.some((key) => revision.recordId.startsWith(`zodiac-dragon:${key}:`)))
}

/** 找当前到点的相位（不写库，只读）；plan 可重复且按刷新节奏，conclusion / expiry-review 仍只一次。 */
export async function listDueEventTradeWork(now: string): Promise<readonly EventTradeWorkRequest[]> {
  const store = configuredEventTradeStore()
  const nowMs = Date.parse(now)
  if (store === undefined || !Number.isFinite(nowMs)) return []
  const requests: EventTradeWorkRequest[] = []
  const seen = new Set<string>()
  const push = (request: EventTradeWorkRequest, options?: Readonly<{ repeatable?: boolean }>): void => {
    const key = `${request.eventKey}:${request.phase}`
    if (seen.has(key)) return
    // plan 是可反复刷新的最新稿；conclusion / expiry-review 仍按 (eventKey, phase) 只入队一次。
    if (options?.repeatable !== true && store.getPhaseRun(request.eventKey, request.phase) !== undefined) return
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
    if (inWindow(nowMs, triggerMs + WINDOW_MS, triggerMs + WINDOW_MS + 24 * HOUR)
      && hasPublishedConclusion(store, work.eventKey, aliases)) {
      push({ eventKey: work.eventKey, eventName: work.title, phase: 'expiry-review', triggerKey: EVENT_TRADE_TRIGGER_KEY_BY_PHASE['expiry-review'], eventSourceType, dueAt: new Date(triggerMs + WINDOW_MS).toISOString(), instruments: work.eligibleInstruments })
    }
  }

  // 日程宏观：只吃丑牛 eligible = true；T−6h 预案、发布 +15m 结论、结论 +60m 到期复盘。
  const from = new Date(nowMs - 24 * HOUR).toISOString()
  // 日期型事件（只有 scheduledDate、待排时刻）要能提前出预案：查询窗放到 60 天。
  const to = new Date(nowMs + Math.max(PLAN_DATE_ONLY_LOOKAHEAD_DAYS * 24 * HOUR, 7 * 24 * HOUR)).toISOString()
  const releases = await queryMacroReleases({ from, to, asOf: now })
  if (releases.state === 'available') {
    for (const row of releases.releases) {
      if (!row.eligibility.eligible) continue
      const eventKey = `bull:${row.releaseKey}`
      // 同一事件已由申猴别名跑出过结论（历史突发结论）：日程相位不再重复出新结论。
      if (aliasedEventAlreadyConcluded(store, aliases, eventKey)) continue
      const eventName = row.title
      const instruments: readonly EventTradeInstrument[] = ['btc', 'eth', 'QQQ', 'SPY']
      // 预案持续刷新：同一事件可多次出预案；只有发布前才刷新，发布后由 conclusion / expiry-review 接管。
      if (row.publishedAt.state !== 'present') {
        const planNow = (): void => {
          push({
            eventKey, eventName, phase: 'plan', triggerKey: EVENT_TRADE_TRIGGER_KEY_BY_PHASE.plan,
            eventSourceType: 'scheduled', dueAt: now, instruments
          }, { repeatable: true })
        }
        const lastRequestedMs = (() => {
          const value = store.getPhaseRun(eventKey, 'plan')?.requestedAt
          return value === undefined ? undefined : Date.parse(value)
        })()
        const scheduledMs = row.scheduledAt === undefined ? undefined : Date.parse(row.scheduledAt)
        if (scheduledMs !== undefined && Number.isFinite(scheduledMs)) {
          const remainingMs = scheduledMs - nowMs
          if (remainingMs > 0 && remainingMs <= PLAN_EXACT_LOOKAHEAD_MS) {
            const tier = PLAN_REFRESH_TIERS.find((candidate) => remainingMs <= candidate.maxMsAhead)
            const everyMs = tier?.everyMs ?? PLAN_REFRESH_TIERS[PLAN_REFRESH_TIERS.length - 1]!.everyMs
            if (lastRequestedMs === undefined || !Number.isFinite(lastRequestedMs) || nowMs - lastRequestedMs >= everyMs) planNow()
          }
        } else if (row.scheduledDate !== undefined && /^\d{4}-\d{2}-\d{2}$/u.test(row.scheduledDate)) {
          const nowDate = new Date(nowMs).toISOString().slice(0, 10)
          const daysAhead = Math.round((Date.parse(`${row.scheduledDate}T00:00:00.000Z`) - Date.parse(`${nowDate}T00:00:00.000Z`)) / PLAN_DAY_MS)
          const everyMs = daysAhead <= PLAN_DATE_ONLY_NEAR_DAYS ? PLAN_DATE_ONLY_NEAR_REFRESH_MS : PLAN_DATE_ONLY_FAR_REFRESH_MS
          if (daysAhead >= 0 && daysAhead <= PLAN_DATE_ONLY_LOOKAHEAD_DAYS
            && (lastRequestedMs === undefined || !Number.isFinite(lastRequestedMs) || nowMs - lastRequestedMs >= everyMs)) {
            planNow()
          }
        }
      }
      if (row.publishedAt.state === 'present') {
        const publishedMs = Date.parse(row.publishedAt.value)
        if (!Number.isFinite(publishedMs)) continue
        const conclusionMs = publishedMs + CONCLUSION_OFFSET_MS
        // 重点二级：发布前预案照常写；发布后只有意外幅度过线（复用丑牛 trigger 口径）才出结论。
        // 一级 / FOMC 仍按原规则在发布 +15m 出结论。
        const isTierTwo = row.eligibility.tier === 2
        const surpriseQualified = !isTierTwo
          || (row.primaryMeasure.surprise !== null && exceedsSurpriseTrigger(row.primaryMeasure.surprise))
        if (surpriseQualified && inWindow(nowMs, conclusionMs, conclusionMs + WINDOW_MS)) {
          push({ eventKey, eventName, phase: 'conclusion', triggerKey: EVENT_TRADE_TRIGGER_KEY_BY_PHASE.conclusion, eventSourceType: 'scheduled', dueAt: new Date(conclusionMs).toISOString(), instruments })
        }
        const expiryMs = conclusionMs + WINDOW_MS
        if (inWindow(nowMs, expiryMs, expiryMs + 24 * HOUR)
          && hasPublishedConclusion(store, eventKey, aliases)) {
          push({ eventKey, eventName, phase: 'expiry-review', triggerKey: EVENT_TRADE_TRIGGER_KEY_BY_PHASE['expiry-review'], eventSourceType: 'scheduled', dueAt: new Date(expiryMs).toISOString(), instruments })
        }
      }
    }
  }
  // 结构日（用户 2026-12-26 定）：执行＝收盘前 60 分钟预案、收盘后 15 分钟复盘；
  // 生效＝开盘前 60 分钟预案、开盘后 15 分钟复盘；公告＝公告后 15 分钟一次预案。
  // 是否可驱动、要不要出预案结论由辰龙判断；丑牛只按相位把事件交进来。
  for (const window of structureWindowReminders(nowMs)) {
    const planMs = Date.parse(window.planAt)
    const phaseMs = Date.parse(window.phaseAt)
    const planEndMs = window.phase === 'announcement' ? Date.parse(window.windowEnd) : phaseMs
    if (Number.isFinite(planMs) && Number.isFinite(planEndMs)
      && inWindow(nowMs, planMs, planEndMs)) {
      push({
        eventKey: window.eventKey,
        eventName: `${window.title} · ${window.phaseLabel}`,
        phase: 'plan',
        triggerKey: EVENT_TRADE_TRIGGER_KEY_BY_PHASE.plan,
        eventSourceType: 'scheduled',
        dueAt: window.planAt,
        instruments: ['QQQ', 'SPY']
      })
    }
    if (window.conclusionAt !== undefined) {
      const conclusionMs = Date.parse(window.conclusionAt)
      if (Number.isFinite(conclusionMs) && inWindow(nowMs, conclusionMs, conclusionMs + WINDOW_MS)) {
        push({
          eventKey: window.eventKey,
          eventName: `${window.title} · ${window.phaseLabel}`,
          phase: 'conclusion',
          triggerKey: EVENT_TRADE_TRIGGER_KEY_BY_PHASE.conclusion,
          eventSourceType: 'scheduled',
          dueAt: window.conclusionAt,
          instruments: ['QQQ', 'SPY']
        })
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
    // 同一组已有在跑的分析：先不挤入队，下一拍再看（单飞由平台保证，这里避免把一次空排队当成已请求）。
    if (runtime.listRuns !== undefined) {
      const groupId = eventGroupIdOf(request.eventKey)
      const active = runtime.listRuns().some((run) => run.eventGroupId === groupId && (run.status === 'queued' || run.status === 'running'))
      if (active) continue
    }
    const outcome = await runtime.requestAnalysis({ eventKey: request.eventKey, eventName: request.eventName, phase: request.phase, triggerKey: request.triggerKey, now: input.now })
    if (outcome === 'queued') {
      const run: EventTradePhaseRun = Object.freeze({
        eventKey: request.eventKey, phase: request.phase, requestedAt: input.now, status: 'requested', eventName: request.eventName
      })
      // plan 记录最近一次请求时刻（覆盖），conclusion / expiry-review 仍保持一次请求幂等。
      if (request.phase === 'plan') store.upsertPhaseRun(run)
      else store.recordPhaseRun(run)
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
