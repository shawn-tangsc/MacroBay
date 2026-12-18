import { officialCalendarFeedsAvailability, officialCalendarSourceIds } from '@capabilities/event-watch/browser'
import type { SourceProjectionInput } from '@capabilities/data-sources'

import { productSourceProjectionInput } from './sourceProjectionInput'

/** 服务侧投影输入：把 event-watch 的日历官方腿判读接到 data-sources 投影端口上。 */
export function productSourceProjectionInputWithCalendar(): SourceProjectionInput {
  return productSourceProjectionInput({
    officialSourceIds: (sources) => officialCalendarSourceIds(sources),
    availability: (sources, officialSourceIds) => officialCalendarFeedsAvailability(sources, officialSourceIds)
  })
}
