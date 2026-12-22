import type { MarketCalendarWriteFailureView } from '@capabilities/event-watch/browser'

/** 日报补采一次日历的结果（产品 `dailyBriefingCalendarCatchUp.ts` 拆分自同形状）。 */
export type BriefingCalendarCatchUp = Readonly<{
  state: 'skipped' | 'no-registered-jobs' | 'collected' | 'unchanged' | 'failed' | 'timeout' | 'unknown'
  timeoutMs?: number
  reasonCode?: 'already-caught-up-this-period' | 'write-failed'
  failureCode?: string
}>

/** 一次运行读到的日历新鲜度（含补采结果）；同一形状由来源侧产出、文档侧消费。 */
export type BriefingCalendarFreshnessReading = Readonly<{
  state: 'available' | 'unavailable' | 'not-wired' | 'source-disabled'
  lastCollectedAt?: string
  lastAttemptAt?: string
  lastAttemptFailed?: boolean
  writeFailure?: MarketCalendarWriteFailureView
  catchUp?: BriefingCalendarCatchUp
}>
