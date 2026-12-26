/**
 * 酉鸡新档（2026-12-26 技术契约 §2.6）的精确触发键与旧三场判别。
 *
 * - `schedule.daily.open`：08:00 读者时区定时定调（daily-strategy 档，单次结构化）；
 * - `market-open.intraday-review`：盘中复判（intraday-review 档，event-line，由监听作业按异动入队）；
 * - 手动刷新仍走既有 `manual.refresh`（不带 moduleId），映射到 daily-strategy 同一档；
 * - 旧三场 `schedule.asia/europe/us.open` 退场：不再匹配新运行，旧记录保留只读。
 */
export const MARKET_OPEN_DAILY_OPEN_TRIGGER_KEY = 'schedule.daily.open' as const
export const MARKET_OPEN_INTRADAY_REVIEW_TRIGGER_KEY = 'market-open.intraday-review' as const

/** 旧三场触发键（只用于新旧判别与旧记录只读，不再产新运行）。 */
export const LEGACY_SESSION_OPEN_TRIGGER_KEYS = Object.freeze([
  'schedule.asia.open', 'schedule.europe.open', 'schedule.us.open'
] as const)

const LEGACY_SESSION_OPEN_PATTERN = /^schedule\.(asia|europe|us)\.open$/u

export function isLegacySessionOpenTriggerKey(triggerKey: string | null | undefined): boolean {
  return typeof triggerKey === 'string' && LEGACY_SESSION_OPEN_PATTERN.test(triggerKey)
}
