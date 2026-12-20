import { createMarketCalendarDisplayNames } from '@capabilities/event-watch/browser'
import { metricConceptOf } from '@capabilities/macro-research/browser'
import { POLICY_PATH_EVENT_METRIC_PRIORITY_CONCEPTS } from '@capabilities/macro-research/browser'

/** 展示名入口：实现已进 event-watch（E3 参数化），这里传产品侧概念映射与优先顺序保调用方。 */
const displayNames = createMarketCalendarDisplayNames({
  metricConceptOf,
  priorityConcepts: POLICY_PATH_EVENT_METRIC_PRIORITY_CONCEPTS
})

export const marketCalendarDisplayNameTally = displayNames.marketCalendarDisplayNameTally
export const marketCalendarDisplayTitle = displayNames.marketCalendarDisplayTitle
