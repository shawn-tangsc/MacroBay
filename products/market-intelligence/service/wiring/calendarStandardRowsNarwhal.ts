/**
 * 产品旧路径薄转发（event-watch 组合根迁入）：Narwhal 标准行 writer 与启动首帧 defer 已迁入
 * `capabilities/event-watch/macro-calendar/calendarStandardRowsNarwhal.ts`。
 */
export {
  calendarStartupFirstFrameTimeoutMs,
  createNarwhalStandardRowsWriter,
  startCalendarStandardRows
} from '@capabilities/event-watch'
export type { NarwhalStandardRowsAppend } from '@capabilities/event-watch'
