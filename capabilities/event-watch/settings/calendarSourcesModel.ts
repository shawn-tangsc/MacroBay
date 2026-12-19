import { calendarFeedRegistry } from '../macro-calendar/calendarFeedRegistry'
import type { DashboardCellShape, DashboardSourceModuleShape, SourceCadenceReadout } from '@capabilities/data-sources'

/**
 * event-watch 的**日历源项配置**数据（2026-12-19 S1）：从产品 `dashboardSourceModules`
 * 与 `sourcesUiRuntime` 搬进能力包。
 *
 * 这里只有数据与纯函数：哪几个源项挂在日历上、官方源各自管什么、格子身份与旧屏逐字一致
 * （`cellKey` 是读者存过的格级开关主键，换不换由读者设置决定，不跟显示名漂）。
 */
export const EVENT_WATCH_CALENDAR_SOURCE_IDS = Object.freeze([
  'macro-calendar-fed',
  'macro-calendar-bea',
  'macro-calendar-bls',
  'macro-calendar-narwhal-economic-data',
  'macro-calendar-narwhal-financial-events',
  'macro-calendar-narwhal-central-bank-activities',
  'macro-calendar-0xrouter-economic-data',
  'macro-calendar-0xrouter-financial-events',
  'macro-calendar-0xrouter-central-bank-activities'
] as const)

/**
 * 官方日历源在「源项配置」里各自管什么（读者语言，产品口径，原样搬来）。
 * 这是市场参数，以前由产品提供给数据源配置界面；现在归拥有这些源项的 event-watch。
 */
export const OFFICIAL_CALENDAR_COVERAGE: Readonly<Record<string, string>> = Object.freeze({
  'macro-calendar-fed': '利率决议',
  'macro-calendar-bea': 'GDP / PCE',
  'macro-calendar-bls': 'CPI / 就业'
})

/** 一条日历源项格：身份与旧产品表同一份（`cellKey` 原样，含历史遗留的 `0xRouter …` 三个键）。 */
function calendarCell(label: string, sourceId: string, cellKey: string): DashboardCellShape {
  return Object.freeze({ label, cellKey, sourceId })
}

/** 日历这一个模块 → 九个源项（官方 3 + 聚合 6）。 */
export const calendarSourceModule: DashboardSourceModuleShape = Object.freeze({
  id: 'macro-calendar',
  labelKey: 'pages.intelligence.portal.dashboard.macroReleaseDynamics.sourceName',
  cells: Object.freeze([
    calendarCell('Fed 官方日程', 'macro-calendar-fed', 'Fed 官方日程'),
    calendarCell('BEA 官方发布', 'macro-calendar-bea', 'BEA 官方发布'),
    calendarCell('[secret] 官方日程', 'macro-calendar-bls', '[secret] 官方日程'),
    /* cellKey 保留旧字面量（旧 `0xRouter …` 那三个），读者存过的格级开关才不会静默重置。 */
    calendarCell('Narwhal 经济数据', 'macro-calendar-narwhal-economic-data', '0xRouter 经济数据'),
    calendarCell('Narwhal 金融事件', 'macro-calendar-narwhal-financial-events', '0xRouter 金融事件'),
    calendarCell('Narwhal 央行活动', 'macro-calendar-narwhal-central-bank-activities', '0xRouter 央行活动'),
    calendarCell('市场日历 · 经济数据', 'macro-calendar-0xrouter-economic-data', '0xrouter-economic-data'),
    calendarCell('市场日历 · 金融事件', 'macro-calendar-0xrouter-financial-events', '0xrouter-financial-events'),
    calendarCell('市场日历 · 央行活动', 'macro-calendar-0xrouter-central-bank-activities', '0xrouter-central-bank-activities')
  ]),
  sourceIds: Object.freeze([...EVENT_WATCH_CALENDAR_SOURCE_IDS])
})

export function calendarSourceFeedOf(sourceId: string): Readonly<{
  owner?: string
  coveredBy?: string
  providerId?: string
  providerDisplayName?: string
}> | undefined {
  return (calendarFeedRegistry as Readonly<Record<string, {
    owner?: string; coveredBy?: string; providerId?: string; providerDisplayName?: string
  }>>)[sourceId]
}

export function calendarCellIdOf(moduleId: string, cell: DashboardCellShape): string {
  return `${moduleId}:${cell.cellKey}`
}

export function calendarCellEnabledOrDefault(value: boolean | undefined, fallback: boolean): boolean {
  return value ?? !fallback
}

/**
 * 通用采集作业 → 日历源项（`SourceCadenceReadout` 同一形状）。
 *
 * `useSourceCadence` 需要一个产品提供的作业 id 前缀，而能力层不许写产品 id；这里按
 * 「作业 id 以源项 id 结尾」配对（同一份前缀拼法），读出来的字段与旧投影逐字相同。
 */
export function readCalendarSourceCadence(
  schedules: readonly Readonly<{ id: string; trigger: { kind: string; intervalMs?: number }; nextRunAt?: string | null; lastRunAt?: string | null; lastRunStatus?: string }>[],
  sourceIds: readonly string[] = EVENT_WATCH_CALENDAR_SOURCE_IDS
): Readonly<Record<string, SourceCadenceReadout>> {
  const ordered = [...sourceIds].sort((left, right) => right.length - left.length)
  const bySource: Record<string, SourceCadenceReadout> = {}
  for (const schedule of schedules) {
    const matched = ordered.find((sourceId) => schedule.id.endsWith(sourceId))
    if (matched === undefined) continue
    const intervalMs = schedule.trigger.kind === 'interval' ? schedule.trigger.intervalMs ?? null : null
    bySource[matched] = {
      registration: 'registered',
      mode: intervalMs === null ? 'unscheduled' : 'interval',
      intervalSeconds: intervalMs === null ? null : Math.round(intervalMs / 1_000),
      nextRunAt: schedule.nextRunAt ?? null,
      lastRunAt: schedule.lastRunAt ?? null,
      running: schedule.lastRunStatus === 'running' || schedule.lastRunStatus === 'queued'
    }
  }
  return bySource
}

/** 源自己的采集开关（投影值）：`false` = 这一项背后的源没开 → 不可编辑、点击跳配置。 */
export function calendarSourceEnabledById(
  view: Readonly<{ groups: readonly { providers: readonly { sources: readonly { sourceId: string; enabled: boolean }[] }[] }[] }> | undefined
): ReadonlyMap<string, boolean> {
  const map = new Map<string, boolean>()
  for (const group of view?.groups ?? []) {
    for (const provider of group.providers) {
      for (const source of provider.sources) map.set(source.sourceId, source.enabled)
    }
  }
  return map
}

export function calendarProviderNamesBySource(
  view: Readonly<{ groups: readonly { providers: readonly { displayName: string; sources: readonly { sourceId: string }[] }[] }[] }> | undefined
): Readonly<Record<string, string>> {
  const names: Record<string, string> = {}
  for (const group of view?.groups ?? []) {
    for (const provider of group.providers) {
      for (const source of provider.sources) names[source.sourceId] = provider.displayName
    }
  }
  return names
}
