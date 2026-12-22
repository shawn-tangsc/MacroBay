import {
  marketCalendarEventTypeDisplayNames, marketCalendarMetricDisplayNames
} from '../macro-calendar/marketCalendarDisplayNameTables'

/** 展示名工厂（E3 参数化）：概念映射与优先顺序由调用方传入，不再直接 import 产品契约。 */
export function createMarketCalendarDisplayNames(config: Readonly<{
  metricConceptOf: (metricKey: string) => string
  priorityConcepts: readonly string[]
}>): Readonly<{
  marketCalendarDisplayNameTally: () => Readonly<{ metricKeys: number; eventTypes: number }>
  marketCalendarDisplayTitle: (input: Readonly<{
    rawTitle: string; eventNameKey: string | undefined; measureKeys?: readonly string[]; locale: 'zh' | 'en'
  }>) => string
}> {
  const unknownDisplayNames = { metricKeys: 0, eventTypes: 0 }
  function marketCalendarDisplayNameTally(): Readonly<{ metricKeys: number; eventTypes: number }> {
    return { ...unknownDisplayNames }
  }
  function marketCalendarDisplayTitle(input: Readonly<{
    rawTitle: string; eventNameKey: string | undefined; measureKeys?: readonly string[]; locale: 'zh' | 'en'
  }>): string {
    if (input.locale !== 'zh') return input.rawTitle
    for (const concept of config.priorityConcepts) {
      const key = input.measureKeys?.find((candidate) => config.metricConceptOf(candidate) === concept)
      if (key === undefined) continue
      const named = marketCalendarMetricDisplayNames[key]
      if (named !== undefined) return named
    }
    if (input.eventNameKey !== undefined) {
      const named = marketCalendarMetricDisplayNames[input.eventNameKey]
      if (named !== undefined) return named
      unknownDisplayNames.metricKeys += 1
    }
    const typed = marketCalendarEventTypeDisplayNames[input.rawTitle]
    if (typed !== undefined) return typed
    unknownDisplayNames.eventTypes += 1
    return input.rawTitle
  }
  return Object.freeze({ marketCalendarDisplayNameTally, marketCalendarDisplayTitle })
}
