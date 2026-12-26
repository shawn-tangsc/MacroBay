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

/** 盘中复判 run 的关联键（2026-12-26 定）：eventGroupId / triggerEventKey 都编码 reviewId。
 * - eventGroupId：`mi-eg-market-open-intraday:<reviewId>`（每次复判一个新组，不同时点各自一组）
 * - triggerEventKey：`market-open:intraday:<reviewId>`（入队时经 requestGroupCorrection 第 5 参写入运行行）
 * 快照/发布路径只从运行行这两个字段解析 reviewId，不从 triggerKey 塞大段 JSON。 */
export const MARKET_OPEN_INTRADAY_EVENT_GROUP_PREFIX = 'mi-eg-market-open-intraday:' as const
export const MARKET_OPEN_INTRADAY_TRIGGER_EVENT_PREFIX = 'market-open:intraday:' as const

export function intradayEventGroupIdOf(reviewId: string): string {
  return `${MARKET_OPEN_INTRADAY_EVENT_GROUP_PREFIX}${reviewId}`
}

export function intradayTriggerEventKeyOf(reviewId: string): string {
  return `${MARKET_OPEN_INTRADAY_TRIGGER_EVENT_PREFIX}${reviewId}`
}

/** 从运行行的 triggerEventKey（优先）或 eventGroupId 解出 reviewId；认不出返回 undefined（不猜）。 */
export function reviewIdOfIntradayRun(input: Readonly<{ triggerEventKey?: string | null; eventGroupId?: string | null }>): string | undefined {
  const eventKey = input.triggerEventKey ?? undefined
  if (typeof eventKey === 'string' && eventKey.startsWith(MARKET_OPEN_INTRADAY_TRIGGER_EVENT_PREFIX)) {
    const id = eventKey.slice(MARKET_OPEN_INTRADAY_TRIGGER_EVENT_PREFIX.length)
    return id.length > 0 ? id : undefined
  }
  const groupId = input.eventGroupId ?? undefined
  if (typeof groupId === 'string' && groupId.startsWith(MARKET_OPEN_INTRADAY_EVENT_GROUP_PREFIX)) {
    const id = groupId.slice(MARKET_OPEN_INTRADAY_EVENT_GROUP_PREFIX.length)
    return id.length > 0 ? id : undefined
  }
  return undefined
}
