import type { MacroMetricKind } from '../../schema/macroMetricAdapterConfig'

/**
 * 日历派生发布时刻的临时注入端口（G11-2）。
 *
 * `blsReleaseCalendar` 已搬去 event-watch，而使用它的 `blsEconomicSeriesParser` 要到 G11-3
 * 才随 macro-research 搬走；这期间由产品装配处把 event-watch 的实现注入，data-sources
 * 不反向 import 能力包（G11）。G11-3 搬 parser 时改直接 import `@capabilities/event-watch`
 * 并删除本文件与注册。
 */
export type DerivedReleaseCalendarPort = Readonly<{
  resolveReleaseTime: (input: { periodKey: string; metricKind: MacroMetricKind }) => string
  caveat: string
}>

let current: DerivedReleaseCalendarPort | undefined

export function registerDerivedReleaseCalendar(port: DerivedReleaseCalendarPort): void {
  current = port
}

export function resetDerivedReleaseCalendarForTests(): void {
  current = undefined
}

export function derivedReleaseCalendar(): DerivedReleaseCalendarPort {
  if (current === undefined) throw new Error('derived-release-calendar-unregistered')
  return current
}
