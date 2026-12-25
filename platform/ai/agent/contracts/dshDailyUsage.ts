/**
 * 首页日期标题「DSH 全天总用量」的共享契约（2026-12-26，用户拍板）。
 *
 * 渲染层只 import type；实现与 SQLite 读取在 `frameworks/dsh/dshDailyUsage.ts`。
 * 口径：DSH 自家 `usage.sqlite` 的 `calls` 表整表汇总，**不过滤** kind/live/provider/model
 * （含 turn、memory、compaction），按读者设置时区的本地日 `[00:00, 次日 00:00)` 左闭右开累加。
 */

export type DshDailyUsageRequest = Readonly<{
  timeZone: string
  /** 读者时区的 YYYY-MM-DD 日期列表（去重升序，最多 366 个）。 */
  days: readonly string[]
}>

export type DshDailyUsageDay = Readonly<{
  day: string
  totalTokens: number
  calls: number
}>

/** 读不到/不可用的闭集原因码（不返回错误原文、路径或会话/模型明细）。 */
export type DshDailyUsageUnavailableReason =
  | 'dsh-home-unavailable'
  | 'usage-db-missing'
  | 'usage-db-busy'
  | 'usage-db-unreadable'
  | 'usage-schema-unsupported'
  | 'usage-query-failed'
  | 'usage-query-timeout'

export type DshDailyUsageResponse =
  | Readonly<{ state: 'available'; days: readonly DshDailyUsageDay[] }>
  | Readonly<{ state: 'unavailable'; reasonCode: DshDailyUsageUnavailableReason }>
  | Readonly<{ state: 'rejected'; reasonCode: 'request-invalid' }>
