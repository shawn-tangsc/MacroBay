/**
 * **日期类播报**（用户 2026-12-03 23:3x）：市场结构日、节假日/休市、期权重要到期。
 *
 * 与「四档播报」是两条完全不同的节奏，所以单独一处判定：
 * - 这三类**不分四档、也不按对象逐条**：一天只出**一条**，同一天几项**并成一句**；
 * - 时点是**前一天 20:00（读者时区）**说「明天（12-06）：…」；
 * - 明天没有就是没有（`none`），**源读不到不许写成「明天没有」**——那是两件事
 *   （`unavailable` + 具名原因，不发）。
 *
 * 三类的事实都来自**既有读口**：市场结构日由 `marketStructureSchedule` 给，节假日来自
 * 交易日历那份事实表，期权到期只认「过线」的那一条（门槛在 `optionsExpirySignificance`，
 * 播报侧不重算）。这里只做**合并与措辞**，不产出第二份日期规则。
 */
export type CalendarDayTypeLabel = Readonly<{ 'zh-CN': string; 'en-US': string }>

export type CalendarDayTypeItem = Readonly<{
  kind: 'market-structure' | 'holiday' | 'option-expiry'
  label: CalendarDayTypeLabel
}>

export type CalendarDayTypeSources = Readonly<{
  /** 交易所当地日期（`YYYY-MM-DD`）：说的是「这一天」。 */
  day: string
  /** 市场结构日：已按这一天过滤好的条目（同一族只留一条）。 */
  marketStructure?: readonly CalendarDayTypeItem[]
  /**
   * 休市/半日市：三态。`unavailable` ＝这份表没读到**或这一年没有表**——
   * 与「确认那天开市」是两件事，不许压成同一句。
   */
  closures?:
    | Readonly<{ state: 'available'; closed: Readonly<{ name?: string }> | null; earlyClose?: Readonly<{ name?: string }> | null }>
    | Readonly<{ state: 'unavailable'; reason: string }>
  /**
   * 期权到期：按**日历当日列表**（用户 12-03 23:4x）——当日列表里有这一天就播，
   * **不看**「当月最大 / 占持仓 ≥10%」那道门槛；那道门槛只管月格点不点蓝线，两处判据互不借用。
   * `unavailable` 是这一路没读到（含尚未接线）：不发并记具名原因，不当作「这天没有到期」。
   */
  optionExpiry?:
    | Readonly<{ state: 'listed'; label: CalendarDayTypeLabel }>
    | Readonly<{ state: 'not-listed' }>
    | Readonly<{ state: 'unavailable'; reason: string }>
}>

export type CalendarDayTypeBroadcast =
  | Readonly<{ state: 'send'; day: string; items: readonly CalendarDayTypeItem[]; rendered: Readonly<Record<'zh-CN' | 'en-US', string>>; dedupeKey: string }>
  /** 明天确实没有这三类事。 */
  | Readonly<{ state: 'none'; day: string }>
  /** 有一路读不到：**不发**，也不写「明天没有」。 */
  | Readonly<{ state: 'unavailable'; day: string; reason: 'closures-unreadable' | 'option-expiry-unreadable' }>

export function calendarDayTypeDedupeKey(day: string): string {
  return `calendar-broadcast-day:${day}`
}

/** 读到但确认没有，与读不到必须分开：前者能不能说「没有」由调用方决定，这里只回答「没读到」。 */
function unavailableReason(sources: CalendarDayTypeSources): 'closures-unreadable' | 'option-expiry-unreadable' | undefined {
  if (sources.closures?.state === 'unavailable') return 'closures-unreadable'
  if (sources.optionExpiry?.state === 'unavailable') return 'option-expiry-unreadable'
  return undefined
}

export function buildCalendarDayTypeBroadcast(sources: CalendarDayTypeSources): CalendarDayTypeBroadcast {
  const blocked = unavailableReason(sources)
  // **读不到就不发**：写「明天没有」等于把「我们没读到」说成「市场很安静」。
  if (blocked !== undefined) return { state: 'unavailable', day: sources.day, reason: blocked }

  const items: CalendarDayTypeItem[] = []
  // 市场结构日：同族只留一条（四巫日与「季度调整生效」是两条事实，各自保留）。
  const seenFamilies = new Set<string>()
  for (const item of sources.marketStructure ?? []) {
    const family = `${item.kind}:${item.label['zh-CN']}`
    if (seenFamilies.has(family)) continue
    seenFamilies.add(family)
    items.push(item)
  }
  if (sources.optionExpiry?.state === 'listed') items.push({ kind: 'option-expiry', label: sources.optionExpiry.label })
  if (sources.closures?.state === 'available') {
    if (sources.closures.closed !== null && sources.closures.closed !== undefined) {
      const name = sources.closures.closed.name
      items.push({ kind: 'holiday', label: { 'zh-CN': name === undefined ? '休市' : `休市（${name}）`, 'en-US': name === undefined ? 'Market closed' : `Market closed (${name})` } })
    } else if (sources.closures.earlyClose !== null && sources.closures.earlyClose !== undefined) {
      const name = sources.closures.earlyClose.name
      items.push({ kind: 'holiday', label: { 'zh-CN': name === undefined ? '半日市' : `半日市（${name}）`, 'en-US': name === undefined ? 'Early close' : `Early close (${name})` } })
    }
  }

  if (items.length === 0) return { state: 'none', day: sources.day }
  /**
   * 标题只放徽记（用户 2026-12-05），所以**日期写进正文**：`明天（12-06）：期权到期`。
   * 只写「明天」不带号，读者的手机隔夜再看就分不清是哪一天。
   */
  const dayLabel = sources.day.slice(5)
  const zh = `明天（${dayLabel}）：${items.map((item) => item.label['zh-CN']).join('、')}`
  const en = `Tomorrow (${dayLabel}): ${items.map((item) => item.label['en-US']).join(', ')}`
  return {
    state: 'send', day: sources.day, items,
    rendered: { 'zh-CN': zh, 'en-US': en },
    dedupeKey: calendarDayTypeDedupeKey(sources.day)
  }
}
