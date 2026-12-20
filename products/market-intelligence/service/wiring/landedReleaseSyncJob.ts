/**
 * 产品旧路径薄转发（event-watch 组合根迁入）：落地同步 job 定义与运行编排已迁入
 * `capabilities/event-watch/macro-calendar/landedReleaseSyncJob.ts`。
 */
export { createLandedReleaseSyncJob, landedReleaseSyncJobPolicy } from '@capabilities/event-watch'
export type { LandedReleaseSyncReport } from '@capabilities/event-watch'
