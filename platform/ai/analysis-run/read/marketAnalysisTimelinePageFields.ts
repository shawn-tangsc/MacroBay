/**
 * 时间轴一页的键集（**唯一一份**，服务端与渲染侧都读它）。
 *
 * 2026-12-04 现场：服务端给旧 `listTimeline` 加了 `briefings`，渲染侧 `sanitizePage` 的精确键集
 * 没跟上，**整页被判非法** → 面板「读取失败」。那不是「忘了同步一次」，而是两边各持一份键表。
 * 所以这里收成一份：加可选列只改 `optional` 一处。
 */
export const marketAnalysisTimelinePageFields = Object.freeze({
  required: Object.freeze(['schemaVersion', 'items', 'nextCursor'] as const),
  optional: Object.freeze(['briefings', 'broadcasts', 'broadcastAttempts', 'refusals'] as const)
})
