import { randomUUID } from 'node:crypto'

import type { AnalysisRun, EventGroup } from '@capabilities/briefing/browser'
import { isDailyMacroDue } from '@capabilities/market-watch/browser'

/**
 * 每日兜底的那一跳（用户 2026-12-08：「宁可每天一条，也不要两天静默」）。
 *
 * 它不走信号、没有越线事件：到点（22:15Z）且今天还没跑过，就用一条常驻的「宏观 · 每日」组
 * 冻一次、交给同一个冻结→分析链路（不另造分析路径）。额度记在日历线——事件线被舆情吃满
 * 正是辰木此前一直不响的根因。
 */
const GROUP_MERGE_KEY = 'macro|daily|ust-rates'

type Repository = Readonly<{
  listEventGroups: () => readonly EventGroup[]
  appendEventGroup: (group: EventGroup) => void
  listRuns: () => readonly AnalysisRun[]
}>

function ensureDailyGroup(deps: Readonly<{ repository: Repository; now: () => string }>): EventGroup {
  const existing = deps.repository.listEventGroups().find(group => group.mergeKey === GROUP_MERGE_KEY)
  if (existing !== undefined) return existing
  const at = deps.now()
  const group: EventGroup = Object.freeze({
    id: `mi-eg-daily-${randomUUID()}`, schemaVersion: 1, status: 'open', groupType: 'macro',
    mergeKey: GROUP_MERGE_KEY, firstObservedAt: at, lastObservedAt: at, reviewDeadlineAt: at,
    eventRefs: [], triggerCount: 0, reviewCount: 0, currentSummaryId: null,
    supersededByGroupId: null, revision: 1, createdAt: at, updatedAt: at
  })
  deps.repository.appendEventGroup(group)
  return group
}

/** 今天（UTC 日）跑过没有：同一触发键、同一 UTC 日的最近入队时刻。 */
function lastRunAtToday(runs: readonly AnalysisRun[], nowIso: string): string | null {
  const day = nowIso.slice(0, 10)
  const same = runs.filter(run => run.triggerKey === 'schedule.macro.daily' && run.queuedAt.slice(0, 10) === day).map(run => run.queuedAt).sort()
  return same.at(-1) ?? null
}

export type DailyMacroTriggerDeps = Readonly<{
  repository: Repository
  /** 取入队函数（装配期它还没定义，所以是 thunk，不是直接引用）。 */
  requestGroupCorrection: () => (eventGroupId: string, triggerKey?: string, moduleId?: string) => Promise<{ eventGroupId: string; queued: true }>
  now: () => string
  /** 有变化才写（用户 2026-12-27）：没有越过门槛的关键读数变化时不入队。 */
  shouldRun?: () => Promise<boolean> | boolean
}>

/** 一次跳动：到点、今天没跑过、且有读数变化才入队；否则什么都不做（不是失败，不记拒绝）。 */
export async function startScheduledDailyMacro(deps: DailyMacroTriggerDeps): Promise<'queued' | 'not-due' | 'unchanged'> {
  const now = deps.now()
  if (!isDailyMacroDue({ now, lastRunAt: lastRunAtToday(deps.repository.listRuns(), now) })) return 'not-due'
  if (deps.shouldRun !== undefined) {
    let changed = false
    try {
      changed = await deps.shouldRun()
    } catch {
      changed = false
    }
    if (!changed) return 'unchanged'
  }
  const group = ensureDailyGroup({ repository: deps.repository, now: deps.now })
  await deps.requestGroupCorrection()(group.id, 'schedule.macro.daily', 'ust-rates')
  return 'queued'
}
