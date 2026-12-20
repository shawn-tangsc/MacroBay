/** 产品旧路径转发壳（2026-12-20）：日历域实现已迁入 `capabilities/event-watch/macro-calendar/`。 */
import { beginCalendarCollectionStreamLine as beginCapabilityCollectionStreamLine } from '@capabilities/event-watch'
import { resolveProductTextKey } from '../../../desktop/shared/i18n/productTextTable'
import { beginSourceCollectionStreamLine as beginProductSourceCollectionStreamLine } from '../jobs/sourceCollectionStreamLine'

export { failCollectionStream, settleOfficialScheduleStream } from '@capabilities/event-watch'
export type { CalendarCollectionStreamLine } from '@capabilities/event-watch'

export function beginCalendarCollectionStreamLine(sourceId: string) {
  return beginCapabilityCollectionStreamLine(sourceId, {
    resolveSourceName: (language, key) => resolveProductTextKey(language, key),
    beginSourceCollectionStreamLine: (input) => beginProductSourceCollectionStreamLine(input)
  })
}
