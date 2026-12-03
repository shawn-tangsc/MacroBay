import { analysisBudgetPolicy } from './analysisBudgetPolicy'
import { analysisRunLineOf, analysisTriggerSourcePolicy, signalModuleOf } from './analysisTriggerSourcePolicy'

/**
 * Counts the automatic runs the budget is spent on.
 *
 * Counted from trigger-ledger decisions rather than from runs, because a decision row is what
 * "we spent a model call for this" means and its `created_at` is immutable. `restart-*`
 * compensation rows are excluded: `recover()` used to re-enqueue runs for work that was already
 * budgeted, and letting those consume the quota would let a restart eat the session slots'
 * reserve. That producer is gone (2026-11-27, the item-triggered entry was deleted), so the
 * exclusion now only keeps **historical** rows from being charged a second time.
 *
 * A row that says `queued` therefore means "this attempt was finally allowed": the trigger line
 * writes its row before the significance gate sees it, and a refusal later flips that same row to
 * `skipped` (by row id). A second skipped row would leave the attempt counted, which is how a day
 * could be charged for calls that never happened.
 *
 * The window is the UTC calendar day, matching the UTC instants stored everywhere else. The
 * per-hour event count is the same filter over the trailing hour, so the day and the hour can only
 * ever disagree about the window, never about which line a delivery belongs to.
 */

export type AnalysisRunCounts = Readonly<{
  /** Every delivery in the window, the session slots included. */
  hourRuns: number
  dayRuns: number
  /** The event line: module-signal keys, day and trailing hour. */
  eventRunsToday: number
  eventRunsThisHour: number
  /**
   * 事件线当天已花，按模块分组（模块日上限 `analysisBudgetPolicy.moduleQuotas` 读它）。
   *
   * 与 `eventRunsToday` 是**同一次 filter 再分一次组**：两条账因此不可能对不上。各算一遍迟早会
   * 出现「线说 12、模块说 13」——那时谁也说不清哪条是错的。
   */
  eventRunsTodayByModule: Readonly<Record<string, number>>
  /** The calendar line: every other data-driven key, day and trailing hour. */
  calendarRunsToday: number
  calendarRunsThisHour: number
  /** Deliveries inside the reserved session-slot line (`schedule.*`). */
  scheduledRunsToday: number
}>

export type RunCounterLedgerRow = Readonly<{
  id: string
  triggerKey: string
  reasonCode: string
  decision: string
  createdAt: string
  /** 这一行最后一次被允许交付的时刻（收口 B）；旧库缺列或旧行为 null。 */
  deliveredAt?: string | null
}>

export type RunCounterRepository = Readonly<{
  listEventGroups?: () => readonly Readonly<{ id: string }>[]
  listTriggerLedger?: (eventGroupId: string) => readonly RunCounterLedgerRow[]
  /** 实际调用次数从 IO 记录读：每次模型调用一行（含失败的调用）。 */
  analysisIo?: Readonly<{ countCreatedSince: (isoInclusive: string) => number }>
}>

export const analysisRunCounterPolicy = Object.freeze({
  version: 'marketAnalysisRunCounterPolicy.v2',
  restartReasonPrefix: 'restart-'
})

function isCompensation(row: RunCounterLedgerRow): boolean {
  return row.reasonCode.startsWith(analysisRunCounterPolicy.restartReasonPrefix)
}

function isDelivered(row: RunCounterLedgerRow): boolean {
  return row.decision === 'queued' && !isCompensation(row)
}

function deliveredAtOf(row: RunCounterLedgerRow): string {
  // 兼容路径：旧库没有这一列、旧行是 null 时按 created_at 算，不许让它们凭空消失。
  return row.deliveredAt ?? row.createdAt
}

function ledgerOf(repository: RunCounterRepository): readonly RunCounterLedgerRow[] {
  const groups = repository.listEventGroups?.() ?? []
  return groups.flatMap(group => [...(repository.listTriggerLedger?.(group.id) ?? [])])
}

function countLine(rows: readonly RunCounterLedgerRow[], line: ReturnType<typeof analysisRunLineOf>): number {
  return rows.filter(row => analysisRunLineOf(row.triggerKey) === line).length
}

/** 事件线行按模块分组。键取自 `signalModuleOf`，与模块闸同一份推导。 */
function countByModule(rows: readonly RunCounterLedgerRow[]): Readonly<Record<string, number>> {
  const byModule: Record<string, number> = {}
  for (const row of rows) {
    const moduleId = signalModuleOf(row.triggerKey)
    if (moduleId === undefined) continue
    byModule[moduleId] = (byModule[moduleId] ?? 0) + 1
  }
  return byModule
}

/**
 * @param excludedRowId the attempt currently being judged. The trigger line writes that row before
 * the gate sees it, so counting it here would charge this attempt twice: once as "already spent" in
 * its own check and again when it later passes.
 */
export function countAnalysisRuns(repository: RunCounterRepository, now: string, excludedRowId?: string): AnalysisRunCounts {
  const nowMs = Date.parse(now)
  const day = now.slice(0, 10)
  const rows = ledgerOf(repository).filter(isDelivered)
    .filter(row => deliveredAtOf(row).slice(0, 10) === day)
    .filter(row => excludedRowId === undefined || row.id !== excludedRowId)
  const hourRows = rows.filter(row => nowMs - Date.parse(deliveredAtOf(row)) < 60 * 60 * 1_000)
  // 事件线当天的行只筛一次，总数与按模块分组都从它来：一次 filter、两个读法。
  const eventRows = rows.filter(row => analysisRunLineOf(row.triggerKey) === 'event')
  return {
    hourRuns: hourRows.length,
    dayRuns: rows.length,
    eventRunsToday: eventRows.length,
    eventRunsThisHour: countLine(hourRows, 'event'),
    eventRunsTodayByModule: countByModule(eventRows),
    calendarRunsToday: countLine(rows, 'calendar'),
    calendarRunsThisHour: countLine(hourRows, 'calendar'),
    scheduledRunsToday: countLine(rows, 'scheduled')
  }
}

/**
 * 「今天实际花了多少次模型调用」——**可查的数，不是估算**。
 *
 * 配额按运行记（一次运行一行，失败也计），但那不等于调用次数：一次运行可能用两次尝试、job 还可能
 * 重试。这里从 IO 记录数今天的调用行，回答的是另一个问题；两个数各有出处，不互相代替。
 */
export type AnalysisModelCallsToday = Readonly<{ day: string; calls: number }>

export function countModelCallsToday(repository: RunCounterRepository, now: string): AnalysisModelCallsToday {
  const day = now.slice(0, 10)
  const calls = repository.analysisIo?.countCreatedSince(`${day}T00:00:00.000Z`) ?? 0
  return Object.freeze({ day, calls })
}

/** The most recent delivered automatic run in one group: the coalescing window's baseline. */
export function lastAutoRunAt(repository: RunCounterRepository, eventGroupId: string, now: string): string | null {
  const rows = (repository.listTriggerLedger?.(eventGroupId) ?? [])
    .filter(isDelivered)
    .filter(row => deliveredAtOf(row) <= now)
    // 排序与返回都用**交付时刻**（收口 4）：重试后交付时刻晚于创建时刻，用创建时刻排会取到一个
    // 偏早的基线，30 分钟合并窗按它判断就会把本该合并的两次分析拆成两次。
    .sort((left, right) => deliveredAtOf(right).localeCompare(deliveredAtOf(left)))
  return rows[0] === undefined ? null : deliveredAtOf(rows[0])
}

/** Exposed so the item path can share the same trigger-key vocabulary. */
export const analysisRunTriggerKeys = analysisTriggerSourcePolicy.gateEligibleTriggerKeys
