/**
 * event-watch 能力（丑牛 · 事件监听台）的公开入口。
 *
 * 迁移中（G11-1 阶段 1）：目录先建，公开入口暂转发 data-sources 中的旧实现；
 * G11-2 搬入实际文件后改为直接导出。manifest 与 lead agent 后补。
 */
export { createMarketEventJsonStorage, createMarketEventStore } from '../data-sources/application/marketEventStore'
export {
  officialCalendarFeedsAvailability,
  officialCalendarSourceIds,
  type CalendarOfficialFeedsAvailability
} from '../data-sources/application/officialCalendarAvailability'
export type {
  EventMatch,
  IntelligenceTimelineFilter,
  IntelligenceTimelineItem,
  IntelligenceTimelinePage,
  IntelligenceTimelineQuery,
  NormalizedMarketEvent
} from '../data-sources/schema/marketEvent'
