import {
  marketCalendarPublicPolicy,
  type MarketCalendarDayNote, type MarketCalendarEvent, type MarketCalendarOptionsExpiry,
  type MarketCalendarPage, type MarketCalendarQuery, type MarketCalendarSource
} from '@capabilities/event-watch/browser'
import { marketCalendarReadPolicy } from '../../application/calendarReadPolicy'

/** 月读口只依赖的查询面（产品 IPC client 的结构形状），不把 IPC client 搬进能力包。 */
export type MarketCalendarMonthQueryClient = Readonly<{
  queryMonth: (input: MarketCalendarQuery) => Promise<MarketCalendarPage>
}>

/**
 * One month of 0xRouter events, following the cursor, with the route's own per-source status.
 *
 * The month query is paged, and reading only its first page is why the dashboard card's upcoming
 * section showed official rows alone: the provider's later days (and with them the events the reader
 * was looking for) sat on page two. This walks the cursor under the same bounded-read policy the
 * calendar page uses, so a caller cannot read without limit and cannot quietly read too little.
 *
 * The sources travel back with the events because two surfaces need them, not just the rows:
 *
 * - the dashboard's calendar card;
 * - the event detail a chart line opens, which prints the provider's own body — including how the
 *   source's last refresh went, and, when the live source has moved past the observation the reader
 *   picked, which observation those values belong to.
 *
 * Returns null when the route is unavailable, so a caller can tell "nothing scheduled" from "we could
 * not read this".
 */
/**
 * 一次按月读的**完整结果**：事件，以及这一路的来源状态。
 *
 * 两者必须一起走：来源状态里有「这条源是不是已经停止出数」和它最后一次成功批次，抽屉要靠它把
 * 「数据可能停在上一次采集」写出来。只传事件的旧形状让那一句永远没地方落地（2026-11-16）。
 */
export type MarketCalendarDayNotesState = typeof marketCalendarPublicPolicy.dayNotesStates[number]

export type MarketCalendarMonthRead = Readonly<{
  events: readonly MarketCalendarEvent[]
  sources: readonly MarketCalendarSource[]
  /**
   * 休市标记这一次读的三态（R47 §5.2 的契约字段，`available` / `unavailable` / `disabled`）。
   *
   * 抽屉只按它决定要不要说「休市标记已关闭」：`disabled` 是**读者自己在设置里关掉了那个源**，
   * 不是数据坏了、也不是这几天没有休市。缺省＝这条读没带这个字段，界面一个字都不多说。
   */
  dayNotesState?: MarketCalendarDayNotesState
  /**
   * 这一月**每天**的状态标记（R47 §5.2 契约字段 `dayNotes`）。
   *
   * 与 `dayNotesState` 是两个问题：三态说「这一次读能不能判」，这份说「哪几天是什么日子」。
   * 它是**按天的**、与事件数无关——今天 0 条事件时它照样在，卡片的日状态槽靠它（§2.5）。
   * 缺省＝这条读没带上（旧快照 / 旧写入路径），调用方不许把它读成「没有休市」。
   */
  dayNotes?: readonly MarketCalendarDayNote[]
  /**
   * 期权月度到期的规模（R46 §5/§6）：一天一条，与 `dayNotes` 同形、同一份月读。
   *
   * 四态在这里原样带出（`available` / `not-collected` / `unreadable` / `missing-underlying-price`），
   * **读侧不再判一次**——判据只在 `readOptionsExpiryPageEntries` 一处。缺省＝这次读没带这个字段。
   */
  optionsExpiry?: readonly MarketCalendarOptionsExpiry[]
}>

export async function readMarketCalendarMonth(
  client: MarketCalendarMonthQueryClient,
  query: Readonly<{ month: string; locale: 'zh' | 'en'; asOf: string }>
): Promise<MarketCalendarMonthRead | null> {
  /**
   * **语言码两侧必须同一写法**（Chief 2026-11-30 实证）：出口校验里 `value.locale === query.locale`
   * 是硬比较，而这条链上游传下来的是界面语言 `'zh-CN' | 'en-US'`，月页里写的却是 `'zh' | 'en'`——
   * 一比就整页判非法，读者看到「暂时读不到」。归一只在这一处做，别再各层随手写。
   */
  const rawLocale: string = query.locale
  const locale: 'zh' | 'en' = rawLocale === 'en-US' || rawLocale === 'en' ? 'en' : 'zh'
  const events: MarketCalendarEvent[] = []
  let sources: readonly MarketCalendarSource[] = []
  let dayNotesState: MarketCalendarDayNotesState | undefined
  let dayNotes: readonly MarketCalendarDayNote[] | undefined
  let optionsExpiry: readonly MarketCalendarOptionsExpiry[] | undefined
  let cursor: string | undefined
  let pages = 0
  do {
    const page: MarketCalendarPage = await client.queryMonth(cursor === undefined ? { ...query, locale } : { ...query, locale, cursor })
    if (page.state !== 'available') return null
    if (events.length + page.events.length > marketCalendarReadPolicy.maximumEvents) return null
    events.push(...page.events)
    // Every page reports the route's sources; the last page read carries the current state.
    sources = page.sources
    // 三态是同一次读的属性，各页同值；首页没带就继续看下一页，别自己补一个默认态。
    dayNotesState = dayNotesState ?? page.dayNotesState
    // 每一页都带同一份月标记；按天合并（先到先得）既挡住重复，也让以后分页下发时不用改调用方。
    dayNotes = mergeByDay(dayNotes, page.dayNotes)
    optionsExpiry = mergeByDay(optionsExpiry, page.optionsExpiry)
    cursor = page.nextCursor
    pages += 1
    if (cursor !== undefined && pages >= marketCalendarReadPolicy.maximumPages) return null
  } while (cursor !== undefined)
  return {
    events, sources,
    ...(dayNotesState === undefined ? {} : { dayNotesState }),
    ...(dayNotes === undefined ? {} : { dayNotes }),
    ...(optionsExpiry === undefined ? {} : { optionsExpiry })
  }
}

/**
 * 按天合并（`dayNotes` 与 `optionsExpiry` 共用这一套）：**一天一条，先到先得**。
 *
 * 契约已经禁止一页里出现重复的 `day`；这里再合成一次是因为「每页同一份」与「以后按页下发」
 * 两种可能都要能走——重复的标记画两次，就是同一天两条主句、两行规模。
 */
function mergeByDay<T extends Readonly<{ day: string }>>(
  current: readonly T[] | undefined,
  incoming: readonly T[] | undefined
): readonly T[] | undefined {
  if (incoming === undefined) return current
  const byDay = new Map<string, T>()
  for (const entry of [...(current ?? []), ...incoming]) {
    if (!byDay.has(entry.day)) byDay.set(entry.day, entry)
  }
  return Object.freeze([...byDay.values()].sort((left, right) => left.day.localeCompare(right.day)))
}
