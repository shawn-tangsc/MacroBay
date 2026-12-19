import type { DashboardCellShape, DashboardSourceModuleShape, SourceCadenceReadout } from '@capabilities/data-sources'

/**
 * intelligence 的**舆情源项配置**数据（2026-12-19 S2）：四个新闻源，从产品
 * `dashboardSourceModules` 的 `news` 模块与 `sourcesUiRuntime` 搬进能力包。
 *
 * 这里只有数据与纯函数：哪几个源项挂在舆情上、格子身份与旧屏逐字一致（`cellKey` 显式
 * 等于源 id——读者存过的格级开关主键，换不换由读者设置决定，不跟显示名漂）。
 */
export const NEWS_SENTIMENT_SOURCE_IDS = Object.freeze([
  'sec-rss',
  'coindesk-rss',
  'binance-announcements',
  'okx-latest-announcements'
] as const)

/** 一条新闻源项格：身份与旧产品表同一份（`label` 是旧表里的展示格名，`cellKey` 显式给）。 */
function newsCell(label: string, sourceId: string): DashboardCellShape {
  return Object.freeze({ label, cellKey: sourceId, sourceId })
}

/** 舆情这一个模块 → 四个新闻源。 */
export const newsSentimentSourceModule: DashboardSourceModuleShape = Object.freeze({
  id: 'news',
  labelKey: 'pages.intelligence.portal.newsSentiment.title',
  cells: Object.freeze([
    newsCell('新闻条目', 'sec-rss'),
    newsCell('新闻条目', 'coindesk-rss'),
    newsCell('新闻条目', 'binance-announcements'),
    newsCell('新闻条目', 'okx-latest-announcements')
  ]),
  sourceIds: Object.freeze([...NEWS_SENTIMENT_SOURCE_IDS])
})

export function newsCellIdOf(moduleId: string, cell: DashboardCellShape): string {
  return `${moduleId}:${cell.cellKey}`
}

export function newsCellEnabledOrDefault(value: boolean | undefined, fallback: boolean): boolean {
  return value ?? !fallback
}

/**
 * 通用采集作业 → 舆情源项（`SourceCadenceReadout` 同一形状）。
 *
 * `useSourceCadence` 需要一个产品提供的作业 id 前缀，能力层不许写产品 id；这里按
 * 「作业 id 以 `:<源项 id>` 结尾」配对（同一份前缀拼法），读数与旧投影逐字相同。
 */
export function readNewsSourceCadence(
  schedules: readonly Readonly<{
    id: string
    trigger: { kind: string; intervalMs?: number }
    nextRunAt?: string | null
    lastRunAt?: string | null
    lastRunStatus?: string
  }>[],
  sourceIds: readonly string[] = NEWS_SENTIMENT_SOURCE_IDS
): Readonly<Record<string, SourceCadenceReadout>> {
  const ordered = [...sourceIds].sort((left, right) => right.length - left.length)
  const bySource: Record<string, SourceCadenceReadout> = {}
  for (const schedule of schedules) {
    const matched = ordered.find((sourceId) => schedule.id.endsWith(`:${sourceId}`))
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
export function newsSourceEnabledById(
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

export function newsProviderNamesBySource(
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
