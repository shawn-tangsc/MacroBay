import { providerReleaseKeyFor } from '../../../../contracts/macro/macroCalendarReleaseIdentity'
import { providerLifecycleState } from '../../../shared/marketCalendarEventLifecycle'
import { optionsExpiryEventNameKey, type CrossAssetEventLineSource } from './crossAssetEventLines'

/**
 * The 0xRouter calendar's events, reduced to the lines this chart may draw.
 *
 * The chart drew only the official route until now — nine release families (CPI, non-farm payrolls,
 * PCE, GDP, FOMC …) — so a day whose releases came through the provider alone (initial claims, retail
 * sales, PPI) showed nothing at all, even though the calendar page and the card listed them. Both
 * routes are read now, and this module decides which of the provider's events may stand beside the
 * official ones.
 *
 * Three bounds, each with a reason:
 *
 * - **Data releases only.** A central-bank speech, a summit or a monthly report is high importance to
 *   the calendar and cannot explain a step in these curves; drawing them fills the plot with lines that
 *   say "something happened" without saying what. The calendar page already groups them apart
 *   (经济指标 / 金融事件 / 央行活动), and this is that same distinction.
 * - **The United States only.** The official route this chart already draws is US-only by its own
 *   contract, so the chart keeps one calendar rather than mixing a UK print into a US-hours move.
 * - **High importance only**, which is the reader's own rule for these lines (design §7.2).
 *
 * The provider's title is the label: it is what the reader saw in the calendar, and the product keeps
 * no second word list for these events. `titleKey` carries the provider's own event key, since the
 * reducer only needs a stable string there — the official vocabulary has no name for a retail-sales
 * print.
 */
export const crossAssetMarketEventLinePolicy = Object.freeze({
  eventType: 'economic-indicator' as const,
  countryCode: 'US' as const,
  importance: 'high' as const
})


/**
 * 只有日期的事件**不许画在时间轴上**（2026-12-10 用户报「CPI 落在 11:00」的根因）。
 *
 * 库里 `US.CORE_CPI.NSA.YOY` 在 12-10 有两行：一行 `scheduled_at = ''`、`time_precision = 'date'`
 * （BLS 官方只给日期），另一行 0xrouter 的 13:30Z。上游把「只有日期」的表现成
 * `<日期>T00:00:00.000Z`——一个**有限但错**的时刻，所以「NaN 才拒」的那道闸拦不住它，
 * 它就被画在当天零点（北京 08:00）、并且因为还没发布而是虚线。
 *
 * 判据用来源自己的 `timePrecision`：`date` = 没有时刻，不参与时间轴。返回 true 表示已拒并记账。
 */
function rejectedForHavingNoInstant(event: Readonly<{ eventKey: string; title: string; scheduledAt: string; timePrecision?: string }>): boolean {
  if (event.timePrecision !== 'date') return false
  console.log(JSON.stringify({
    marker: 'MI_CURVE_EVENT_NO_INSTANT',
    eventKey: event.eventKey,
    title: event.title,
    scheduledAt: event.scheduledAt,
    reason: 'date-only'
  }))
  return true
}

/** The provider's own name for the release, and where other surfaces can look it up again. */
function readEvent(value: unknown): Readonly<{
  eventKey: string; title: string; countryCode: string | null; eventType: string
  importance: string; scheduledAt: string; providerActual?: unknown
  /** `minute` = 有真实发布时刻；`date` = 只有日期（没有时刻）。 */
  timePrecision?: string
  eventNameKey?: string
  officialEventKey?: string
}> | undefined {
  if (!value || typeof value !== 'object') return undefined
  const record = value as Record<string, unknown>
  const officialLink = record.officialLink as Record<string, unknown> | undefined
  return Object.freeze({
    eventKey: typeof record.eventKey === 'string' ? record.eventKey : '',
    title: typeof record.title === 'string' ? record.title : '',
    countryCode: typeof record.countryCode === 'string' ? record.countryCode : null,
    eventType: typeof record.eventType === 'string' ? record.eventType : '',
    importance: typeof record.importance === 'string' ? record.importance : '',
    scheduledAt: typeof record.scheduledAt === 'string' ? record.scheduledAt : '',
    ...(typeof record.timePrecision === 'string' ? { timePrecision: record.timePrecision } : {}),
    ...(record.providerActual === undefined ? {} : { providerActual: record.providerActual }),
    ...(typeof record.eventNameKey === 'string' ? { eventNameKey: record.eventNameKey } : {}),
    ...(officialLink && typeof officialLink.officialEventKey === 'string' ? { officialEventKey: officialLink.officialEventKey } : {})
  })
}

/**
 * The market route's events this chart may draw, minus the ones the official route already draws.
 *
 * A provider observation that names its official counterpart is that counterpart: its
 * `officialLink.officialEventKey` is the calendar's own identity for the release, so the official row
 * is compared by it rather than by title — the two routes name the same print differently
 * (「消费者物价指数（CPI）」 versus 「9月未季调消费者物价指数(年率)」), and comparing titles would draw
 * one release twice. When the official route has not collected that release, the provider's copy is
 * kept: the line is the reader's only notice that it happened.
 */
/** 会被画进图里的官方事件键（按窗口过滤）。 */
export function officialEventKeysInWindow(
  events: readonly Readonly<{ eventKey: string; atMs: number }>[],
  fromMs: number,
  toMs: number
): readonly string[] {
  // 用 `atMs` 而不是再解析一次时间：那正是画线时用来判断"这条在不在窗口里"的同一个数。
  return events.filter(event => event.atMs >= fromMs && event.atMs <= toMs).map(event => event.eventKey)
}

/** 官方决议日（`US.FOMC.YYYY-MM-DD`）：FOMC 的身份只按「类别 + 日期」认，不读标题措辞。 */
export function fomcDecisionDatesOf(officialEventKeys: readonly string[]): readonly string[] {
  return officialEventKeys.flatMap((key) => {
    const match = /^US\.FOMC\.(\d{4}-\d{2}-\d{2})$/.exec(key)
    return match === null ? [] : [match[1]!]
  })
}

export function crossAssetMarketEventSources(values: readonly unknown[], officialEventKeys: readonly string[]): readonly CrossAssetEventLineSource[] {
  const official = new Set(officialEventKeys)
  const fomcDecisionDates = fomcDecisionDatesOf(officialEventKeys)
  const sources: CrossAssetEventLineSource[] = []
  for (const value of values) {
    const event = readEvent(value)
    if (!event || event.eventKey.length === 0 || event.title.length === 0) continue
    /**
     * 期权到期（2026-11-27）：规则生成的月度结算——`financial-event`、`GLB`、日历不给重要性等级。它靠
     * `kind: 'expiry'` 进图，所以走这三道过滤器之前先接住它；官方那份已经在窗口里时仍按身份去重，
     * 同一分钟只留一条线。
     */
    if (event.eventNameKey === optionsExpiryEventNameKey) {
      if (rejectedForHavingNoInstant(event)) continue
      if (event.officialEventKey !== undefined && official.has(event.officialEventKey)) continue
      const atMs = Date.parse(event.scheduledAt)
      if (!Number.isFinite(atMs)) continue
      sources.push({
        eventKey: event.eventKey, titleKey: optionsExpiryEventNameKey, title: event.title,
        countryCode: event.countryCode, importance: 'unrated', eventType: 'financial-event',
        lifecycleState: providerLifecycleState(event), atMs, source: 'market', kind: 'expiry',
        ...(event.eventNameKey === undefined ? {} : { eventNameKey: event.eventNameKey })
      })
      continue
    }
    if (event.eventType !== crossAssetMarketEventLinePolicy.eventType) continue
    if (event.countryCode !== crossAssetMarketEventLinePolicy.countryCode) continue
    if (event.importance !== crossAssetMarketEventLinePolicy.importance) continue
    if (event.officialEventKey !== undefined && official.has(event.officialEventKey)) continue
    if (rejectedForHavingNoInstant(event)) continue
    const atMs = Date.parse(event.scheduledAt)
    /**
     * 没有时刻的事件**一律不画**，并留一行诊断（2026-12-10）。
     *
     * 库里确实有 `scheduled_at` 为空串的行（同一天既有正确的 13:30Z，也有空的）；这类行解析成
     * `NaN`，以前靠窗口检查兜，而 NaN 比不过任何数、直接穿过去画在中间。现在这里先拦，
     * 同时把那一条报出来——静默跳过会让「这天有几场发布」对不上账。
     */
    if (!Number.isFinite(atMs)) {
      console.log(JSON.stringify({
        marker: 'MI_CURVE_EVENT_NO_INSTANT',
        eventKey: event.eventKey,
        title: event.title,
        scheduledAt: event.scheduledAt
      }))
      continue
    }
    // 已注册的发布用**官方键**当身份（设计 145 §8 B 的命名映射），所以同一次发布从两条路线来时
    // 图上是一条线；映射缺失或歧义时带上 provider 自己的事件键——它不成身份，去重会退回按措辞。
    const releaseKey = providerReleaseKeyFor({ title: event.title, eventType: event.eventType,
      scheduledDate: event.scheduledAt.slice(0, 10) }, fomcDecisionDates)
    sources.push({
      eventKey: event.eventKey, titleKey: releaseKey ?? event.eventKey, title: event.title, countryCode: event.countryCode,
      importance: 'high', eventType: 'economic-indicator', lifecycleState: providerLifecycleState(event),
      atMs, source: 'market',
      // 指标码透传（不改语义）：名字带认发布族只认码，不认措辞。
      ...(event.eventNameKey === undefined ? {} : { eventNameKey: event.eventNameKey })
    })
  }
  return Object.freeze(sources)
}
