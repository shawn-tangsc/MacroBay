/**
 * 开盘钟楼的节奏（③ 层）：三个开盘时点（08:00 / 16:00 / 24:00 本地墙钟）、覆盖窗、补跑窗、
 * 每拍一场。能力自己定义节奏，产品只决定启用哪些能力（设计 §2.2）。
 *
 * 只取共享的拍间隔：`tickIntervalMs` 是分析通用拍（子鼠信号也按它算步长），留在 market-watch 的
 * `analysisSchedulePolicy`；盘口的场次、覆盖窗、补跑窗归本能力。
 */
import { analysisSchedulePolicy } from '@capabilities/market-watch/browser'
import type { AnalysisSessionSlot } from '@capabilities/shared-contracts'

export const marketOpenSchedulePolicy = Object.freeze({
  version: 'marketOpenSchedulePolicy.v2',
  /**
   * 新酉鸡 08:00 单档（2026-12-26）：读者时区每天 08:00 一档，自动重试 08:00/08:05/08:15，
   * 10:00 截止；旧三场退场（旧字段留在下面只为旧记录只读与旧覆盖函数）。
   */
  dailySlotId: 'daily' as const,
  dailyOpenHour: 8,
  /** 自动整跑时刻偏移（相对 08:00）：首跑 0、第一次重试 +5m、第二次重试 +15m。 */
  dailyAttemptOffsetsMs: Object.freeze([0, 5 * 60 * 1_000, 15 * 60 * 1_000]),
  /** 10:00 截止：scheduledFor + 2h 之后不发起、不算成功发布。 */
  dailyCutoffAfterMs: 2 * 60 * 60 * 1_000,
  /** 每日档的拍间隔：5 分钟（08:05/08:15 重试时点要能被拍到）。 */
  dailyTickIntervalMs: 5 * 60 * 1_000,
  dailyCatchUpWindowMs: 24 * 60 * 60 * 1_000,
  /** How often the tick asks whether a slot is due (shared analysis tick; no second clock). */
  tickIntervalMs: analysisSchedulePolicy.tickIntervalMs,
  /**
   * The three opens, as local wall-clock hours. `us` is 24:00 — the day boundary, which is hour 0
   * of the day it closes.
   */
  slots: Object.freeze([
    Object.freeze({ slot: 'asia' as AnalysisSessionSlot, hour: 8 }),
    Object.freeze({ slot: 'europe' as AnalysisSessionSlot, hour: 16 }),
    Object.freeze({ slot: 'us' as AnalysisSessionSlot, hour: 0 })
  ]),
  /**
   * A slot counts as delivered when a queued ledger row for its trigger key lands inside this
   * window. It is also the retry window: a slot whose request failed has no ledger row, so the
   * next tick inside the window tries again.
   */
  coverageWindowMs: 2 * 60 * 60 * 1_000,
  /**
   * How far back a missed open is still worth running on startup. Beyond this the gap is history,
   * not a slot: a machine that was off for a week must not run twenty model calls on open.
   */
  catchUpWindowMs: 24 * 60 * 60 * 1_000,
  /**
   * One open per tick, and it is the newest unserved one. Catching up is not a backlog: older
   * opens are history — the data they would have described has been superseded.
   */
  maxRunsPerTick: 1
})
