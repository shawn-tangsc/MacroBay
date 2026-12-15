import type { MarketCalendarQuery } from './marketCalendarQueryContracts'
import { isMarketCalendarEvent, isMarketCalendarQuery, marketCalendarPublicPolicy, marketExact, marketInstant }
  from './marketCalendarQueryContracts'
import { isDayNotesStateForPage, isOptionsExpiryForPage, type MarketCalendarPageFieldPrimitives }
  from './marketCalendarPageFieldContracts'

/**
 * 一张月页**为什么**没通过出口校验（Chief 2026-12-10）。
 *
 * 2026-12-09 18:52 那场 `macro-calendar.month-read-fallback`（8 分钟 6117 条，全部
 * `mismatch=shape`）只说清「形状没过」，没说清是哪一条——所以下一次复现还得靠猜。
 * 这里把 `isMarketCalendarPage` 那一长串条件**逐条命名**，失败时只记一个判据名。
 *
 * 三条纪律：
 * - **诊断不改校验**：放行与拦截只有 `isMarketCalendarPage` 一处；这里只找出第一条不满足的，
 *   结果进日志，不参与判定。两者一致性由用例双向钉住（合法 ⇒ undefined，非法 ⇒ 有名字）。
 * - **只记判据名**：与那条日志同一口径——不记事件内容与值。
 * - **闭集**：名字是固定枚举，认不出的一律 `other`，不拼自由文本。
 *
 * **关于「是不是 Vite 热更把模块换了半个」**（2026-12-10 Chief 要求写进说明，别再让下一个人
 * 以为代码本身必坏）——按日志实测：
 * - 那 6117 条落在 `2026-12-09T18:52:15.334Z → 18:59:52.920Z`（约 7.6 分钟），全部 `mismatch=shape`；
 * - **这 7.6 分钟里 Vite reload 失败 0 条**；最近的一批是 `19:08:11Z` 的 71 条，洪水结束 8 分钟后才出现
 *   （应是当时正在改这条线文件所致），与这次洪水**无因果**；
 * - 真库副本上把 `12/01` 那个月页在 18:52:15 / 19:05 / 03:00 三个时刻重放，都合法 ⇒ 根因**待复现**，
 *   不许写成「热更半换模块」也不许写成「已修好」；下次复现看这条日志里的 `shapeFail`。
 *
 * **那场洪水其实是两件事，互不替代**（Chief 2026-12-10 定，别用一件的绿灯去关另一件）：
 * - ① **12 次/秒的重复请求**：已修（`9b623d11e`，DashboardMacroRow 每帧现算 `nowIso` 当依赖，
 *   一帧读两个月）。判据是**真机** `month-read-fallback` 每分钟 ≤1 条。
 * - ② **那一页形状非法**：待复现（本文件服务的正是它）。判据是下次出现时日志带 `shapeFail` 名字，
 *   按名字改，不放宽校验。
 */
export type MarketCalendarPageShapeProblem =
  | 'state'
  | 'page-fields'
  | 'day-notes'
  | 'options-expiry'
  | 'month'
  | 'locale'
  | 'data-start-date'
  | 'events-array'
  | 'events-count'
  | 'event-shape'
  | 'event-source-observed-after-asOf'
  | 'event-month-prefix'
  | 'sources-array'
  | 'sources-length'
  | 'sources-kind'
  | 'sources-observed-after-asOf'
  | 'next-cursor'
  | 'page-bytes'

/** 与 `marketCalendarQueryContracts` 里那两份原语同义（那边没导出，这里只为跑字段校验器）。 */
const primitives: MarketCalendarPageFieldPrimitives = Object.freeze({
  exact: marketExact,
  instant: marketInstant,
  safeArray: <T>(value: unknown, item: (entry: unknown) => entry is T): value is readonly T[] =>
    Array.isArray(value) && value.every((entry) => item(entry)),
  text: (value: unknown): value is string => typeof value === 'string' && value.length > 0,
  dayNotes: Object.freeze({
    states: marketCalendarPublicPolicy.dayNotesStates as readonly string[],
    exchange: marketCalendarPublicPolicy.dayNoteExchange,
    country: marketCalendarPublicPolicy.dayNoteCountry,
    localTimePattern: marketCalendarPublicPolicy.dayNoteLocalTimePattern,
    maximum: marketCalendarPublicPolicy.maximumDayNotes
  }),
  optionsExpiry: Object.freeze({
    states: marketCalendarPublicPolicy.optionsExpiryStates as readonly string[],
    maximum: marketCalendarPublicPolicy.maximumOptionsExpiryEntries
  })
})

const pageFields = ['state', 'month', 'locale', 'asOf', 'events', 'sources',
  'nextCursor', 'dataStartDate', 'dayNotes', 'dayNotesState', 'optionsExpiry'] as const

export function marketCalendarPageShapeProblem(value: unknown, query: unknown): MarketCalendarPageShapeProblem | undefined {
  if (!isMarketCalendarQuery(query)) return 'page-fields'
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return 'page-fields'
  const page = value as Record<string, unknown>
  if (page.state !== 'available') return 'state'
  // 可选字段先行（与 `isMarketCalendarPage` 同序）：休市标记与期权规模各有自己的闭集，
  // 规则的唯一出处仍是那两个校验器，这里只把它失败的结论翻成一个名字。
  // 两个字段各自的三态**无条件**校验（与 `isMarketCalendarPage` 同序同范围）：只看 `dayNotes`
  // 有没有值时，`dayNotesState` 落进闭集外（"weird"）会整页判非法，诊断却说不出名字。
  if (!isDayNotesStateForPage(page, query.month, primitives)) return 'day-notes'
  if (!isOptionsExpiryForPage(page, query.month, primitives)) return 'options-expiry'
  if (!Object.getOwnPropertyNames(page).every((field) => (pageFields as readonly string[]).includes(field))) return 'page-fields'
  if (!pageFields.slice(0, 6).every((field) => Object.hasOwn(page, field))) return 'page-fields'
  if (page.month !== query.month) return 'month'
  if (page.locale !== query.locale) return 'locale'
  if (Object.hasOwn(page, 'dataStartDate') && page.dataStartDate !== null &&
    !(typeof page.dataStartDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(page.dataStartDate))) return 'data-start-date'
  if (!Array.isArray(page.events)) return 'events-array'
  if (page.events.length > marketCalendarPublicPolicy.maximumEvents) return 'events-count'
  for (const entry of page.events as readonly Record<string, unknown>[]) {
    if (!isMarketCalendarEvent(entry)) return 'event-shape'
    if (!(String(entry.sourceObservedAt) <= query.asOf)) return 'event-source-observed-after-asOf'
    if (!String(entry.scheduledAt).startsWith(`${query.month}-`)) return 'event-month-prefix'
  }
  const kinds = marketCalendarPublicPolicy.kinds as readonly string[]
  if (!Array.isArray(page.sources)) return 'sources-array'
  if (page.sources.length !== kinds.length) return 'sources-length'
  for (const [index, entry] of (page.sources as readonly Record<string, unknown>[]).entries()) {
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) return 'sources-array'
    if (entry.eventType !== kinds[index]) return 'sources-kind'
    if (typeof entry.sourceObservedAt === 'string' && entry.sourceObservedAt > query.asOf) return 'sources-observed-after-asOf'
    const attempt = entry.latestAttempt as Record<string, unknown> | undefined
    if (attempt !== undefined && typeof attempt.attemptedAt === 'string' && attempt.attemptedAt > query.asOf) return 'sources-observed-after-asOf'
  }
  if (Object.hasOwn(page, 'nextCursor') && !(typeof page.nextCursor === 'string' &&
    marketCalendarPublicPolicy.opaquePattern.test(page.nextCursor))) return 'next-cursor'
  if (new TextEncoder().encode(JSON.stringify(page)).length > marketCalendarPublicPolicy.pageBytes) return 'page-bytes'
  return undefined
}

/** 日志用：把 `isMarketCalendarPage` 的三种失败归成一个闭集名字（成功时 `undefined`）。 */
export function marketCalendarPageShapeProblemOf(value: unknown, query: MarketCalendarQuery): MarketCalendarPageShapeProblem | undefined {
  return marketCalendarPageShapeProblem(value, query)
}
