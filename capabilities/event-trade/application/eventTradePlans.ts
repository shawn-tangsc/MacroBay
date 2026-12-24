/**
 * 事件交易 · 预案发布与读口（用户 2026-12-25：预案要一直调整，不是 T−6h 写一次就结束）。
 *
 * - 读口：按 eventKey 给最新一份预案；`empty` = 确实没有预案，`unavailable` = 读不到/未接线。
 * - 发布：扫已完成的 `event-trade.plan` 运行摘要里的 `eventTradePlan`（形状不合不入库、不伪造），
 *   同一 eventKey 每次新结果覆盖为最新版（version 递增）。
 */
import type { EventTradePlanRecord, EventTradePlanView } from '../contracts/eventTradePlan'
import { eventTradePlanProblem } from '../contracts/eventTradePlan'
import type { EventTradePhaseRun } from '../contracts/eventTradePhases'
import { EVENT_TRADE_TRIGGER_KEY_BY_PHASE } from '../contracts/eventTradePhases'
import type { EventTradeTriggerRuntime } from './eventTradeTriggers'
import { platformTriggerRuntime } from './eventTradeTriggers'
import { configuredEventTradeStore } from './readModels'

const CANONICAL_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/
function isCanonicalUtc(value: unknown): value is string {
  return typeof value === 'string' && CANONICAL_UTC.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value
}

export type QueryEventTradePlanInput = Readonly<{ eventKey: string; asOf?: string }>

export function queryEventTradePlan(input: QueryEventTradePlanInput): EventTradePlanView {
  const asOf = input.asOf ?? new Date().toISOString()
  if (!Number.isFinite(Date.parse(asOf))) return { state: 'unavailable', reason: 'invalid-as-of' }
  const eventKey = input.eventKey.trim()
  if (eventKey.length === 0) return { state: 'unavailable', reason: 'invalid-event-key' }
  const store = configuredEventTradeStore()
  if (store === undefined) return { state: 'unavailable', reason: 'not-wired' }
  const plans = store.readEventTradePlans()
  if (plans === undefined) return { state: 'unavailable', reason: 'store-unreadable' }
  const record = plans.find((plan) => plan.eventKey === eventKey)
  return record === undefined
    ? { state: 'empty', asOf, eventKey }
    : { state: 'available', asOf, record }
}

export type PublishEventTradePlansResult = Readonly<{
  state: 'completed' | 'unavailable'
  published: number
  skipped: number
  reason?: string
}>

type Candidate = Readonly<{
  eventKey: string
  eventName: string
  plan: EventTradePlanRecord['plan']
  generatedAt: string
  runId: string
  snapshot: EventTradePlanRecord['snapshot']
}>

/**
 * 已完成的 `event-trade.plan` 运行 → 最新预案记录。
 * 同一 runId 不重复发布；不同 run 以 `generatedAt` 较新者覆盖旧版（同 eventKey version +1）。
 */
export async function publishCompletedEventTradePlans(
  input: Readonly<{ now: string; runtime?: EventTradeTriggerRuntime }> = { now: new Date().toISOString() }
): Promise<PublishEventTradePlansResult> {
  const store = configuredEventTradeStore()
  if (store === undefined) return { state: 'unavailable', published: 0, skipped: 0, reason: 'not-wired' }
  const runtime = input.runtime ?? platformTriggerRuntime()
  if (runtime === undefined || runtime.listConclusions === undefined || runtime.getSummary === undefined || runtime.getRun === undefined) {
    return { state: 'unavailable', published: 0, skipped: 0, reason: 'analysis-runtime-unavailable' }
  }
  let skipped = 0
  const seenRuns = new Set<string>()
  const candidates: Candidate[] = []
  for (const entry of runtime.listConclusions()) {
    const run = runtime.getRun(entry.analysisRunId) as Readonly<{
      id?: string; status?: string; triggerKey?: string; triggerEventKey?: string | null;
      eventGroupId?: string; snapshotId?: string; snapshotHash?: string; completedAt?: string | null
    }> | undefined
    if (run === undefined || run.status !== 'succeeded' || run.triggerKey !== EVENT_TRADE_TRIGGER_KEY_BY_PHASE.plan) continue
    if (entry.summaryRef === null) { skipped += 1; continue }
    const runId = run.id ?? entry.analysisRunId
    if (seenRuns.has(runId)) continue
    seenRuns.add(runId)
    const summary = runtime.getSummary(entry.summaryRef) as Readonly<{ eventTradePlan?: unknown }> | undefined
    if (summary === undefined || summary.eventTradePlan === undefined) { skipped += 1; continue }
    if (eventTradePlanProblem(summary.eventTradePlan) !== undefined) { skipped += 1; continue }
    const eventGroup = run.eventGroupId === undefined ? undefined : runtime.getEventGroup?.(run.eventGroupId) as Readonly<{ eventRefs?: readonly string[] }> | undefined
    const eventKey = run.triggerEventKey ?? eventGroup?.eventRefs?.[0]
    if (eventKey === undefined || eventKey.trim().length === 0 || run.snapshotId === undefined || run.snapshotHash === undefined) {
      skipped += 1
      continue
    }
    const generatedAt = typeof run.completedAt === 'string' && isCanonicalUtc(run.completedAt) ? run.completedAt : input.now
    const phaseRun: EventTradePhaseRun | undefined = store.getPhaseRun(eventKey, 'plan')
    const eventName = phaseRun?.eventName ?? store.getEventWork(eventKey)?.title ?? eventKey
    candidates.push(Object.freeze({
      eventKey,
      eventName,
      plan: summary.eventTradePlan as EventTradePlanRecord['plan'],
      generatedAt,
      runId,
      snapshot: Object.freeze({ id: run.snapshotId, sha256: run.snapshotHash })
    }))
  }
  candidates.sort((left, right) => Date.parse(left.generatedAt) - Date.parse(right.generatedAt) || left.runId.localeCompare(right.runId))
  let published = 0
  for (const candidate of candidates) {
    const existing = store.getEventTradePlan(candidate.eventKey)
    if (existing !== undefined) {
      if (existing.runId === candidate.runId) continue
      if (Date.parse(existing.generatedAt) > Date.parse(candidate.generatedAt)) continue
    }
    const saved = store.saveEventTradePlan({
      eventKey: candidate.eventKey,
      eventName: candidate.eventName,
      plan: candidate.plan,
      generatedAt: candidate.generatedAt,
      runId: candidate.runId,
      snapshot: candidate.snapshot
    })
    if (saved === undefined) skipped += 1
    else published += 1
  }
  return { state: 'completed', published, skipped }
}
