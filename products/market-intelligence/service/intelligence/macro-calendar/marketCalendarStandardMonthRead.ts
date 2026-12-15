import type { DatabaseSync } from 'node:sqlite'

import { marketCalendarPublicPolicy } from '../../../contracts/macro/marketCalendarQueryContracts'

import { calendarStandardTablePolicy, type CalendarIdentityKind, type CalendarReleaseStatus }
  from './marketCalendarStandardTable'
import { calendarEventKeyOfIdentity } from './marketCalendarEventIdentity'
import { readValueSourceProviders } from './0xrouter-calendar/marketCalendarStandardProjection'
import { parseWebBackfillJson, type CalendarWebBackfillByMeasure } from './macroCalendarWebBackfillValues'

/**
 * **读取侧的唯一入口**：一个月的日历行，从标准表读。
 *
 * 三条边界的写死方式：
 * 1. **日历语义默认看不到估算**：默认读只读视图（`row_kind = 'release'`）。分析侧要按身份取
 *    「最新估算」时才传 `includeEstimates: true`，那时读基表。**日历页不许传 `true`**——
 *    否则三次 GDP 即时预测会变成三次发布（用例钉住）。
 * 2. **「没有」与「读不到」两种状态**：这里失败就抛，由调用方翻译成 `unavailable`；
 *    返回空数组只有一种意思——这个月确实没有发布。
 * 3. 身份与出处一起给：稳定身份串（`国家|码|期间|首发布日`）、`observed_at`、来源 provider、
 *    时间精度、生命周期状态。少任何一个，消费方都会静默少东西。
 */
const parseReleaseDates = (json: string): readonly string[] => {
  try {
    const parsed = JSON.parse(json) as unknown
    return Array.isArray(parsed) ? parsed.filter((value): value is string => typeof value === 'string') : []
  } catch { return [] }
}

export type StandardMonthRow = Readonly<{
  /** 稳定身份：同一行永远同一个串，跨查询可比。 */
  identityKey: string
  countryCode: string
  metricKey: string
  periodKey: string
  firstScheduledDate: string
  scheduledDate: string
  scheduledAt?: string
  timePrecision: 'minute' | 'date'
  rowKind: 'release' | 'estimate'
  /** 这一期的每一次排期（合并前那几行的日期，升序）；只有合并过的行才有。 */
  releaseDates?: readonly string[]
  /** 这一期发布过几次（同源多次真实发布 / 跨源合并前的行数）；缺省按 1。 */
  releaseCount?: number
  /** 写入侧存下来的「这是什么」；空值＝还没回填，读侧退前缀规则。 */
  eventType?: 'economic-indicator' | 'financial-event' | 'central-bank-activity'
  status: CalendarReleaseStatus
  identityKind: CalendarIdentityKind
  /** `source` 身份行才有：源原文名（标准码的显示名去名表查）。 */
  sourceLabel?: string
  /** 源原文名的英文版（标准表有 `source_label_en` 这一列）：英文界面的回退用它，不出中文原文名。 */
  sourceLabelEn?: string
  /**
   * **源自己的稳定指标 id**（`series_id`）：登记过的显示名按它查，不按 `metric_key`——
   * 数组身份第一段每次发布都换一个，拿它查登记表永远落空。
   */
  seriesId?: string
  sourceProviderId: string
  /**
   * 这一行的值被**哪些来源写过值**（append-only 并集）。标记按集合判，与市场观测投影同一处实现
   * （`coverageForValueSources`）——两条路径各写一次，就是标记随采集顺序翻转的成因。
   */
  valueSourceProviders: readonly string[]
  sourceEventId: string
  observedAt: string
  /** 值：键是 `actual` / `previous` / `consensus`；空对象＝没有值。 */
  values: Readonly<Record<string, string>>
  /**
   * **网上回补值**（用户 2026-12-07）：按测度存，读侧只在官方没有那个测度时才用（优先级在
   * `macroCalendarWebBackfillValues` 一处判）。没有回补值就不带这个键。
   */
  webBackfill?: CalendarWebBackfillByMeasure
  /**
   * **我们判的档**（`importance_grade`）；没有就是没有（字段不出现＝未分级）。
   *
   * 不读标准表旧列 `importance`——那是**源给的**档，只作源侧证据留在库里（R44 技术方案 §2.2）。
   * 两个方向的错误都钉着用例：源写 low/我们判高 → 读到高；我们没判 → 字段不出现，
   * 不拿源写的 high 顶上、也不降成 low。
   */
  importance?: 'high' | 'medium' | 'low'
}>

const monthBounds = (month: string): Readonly<{ start: string; endExclusive: string }> => {
  const [year, monthNumber] = month.split('-').map(Number)
  const end = new Date(Date.UTC(year!, (monthNumber ?? 1) - 1, 1))
  end.setUTCMonth(end.getUTCMonth() + 1)
  return { start: `${month}-01`, endExclusive: end.toISOString().slice(0, 10) }
}

export function readStandardCalendarMonth(database: DatabaseSync, input: Readonly<{
  month: string
  limit?: number
  /**
   * **这次读的快照上界**（`asOf`）：观测时刻晚于它的行**不许进页**。
   *
   * 出口契约写着 `sourceObservedAt <= query.asOf`（`asOfVisibility`），而这里原来只按月切行；
   * 采集器每分钟都在写，于是「请求时刻那一秒之后才被观测到」的行会混进页里，整页被判非法、
   * 回落旧源——2026-11-30 真机 `macro-calendar.month-read-fallback reason=invalid-page
   * mismatch=shape` 就是这么来的（复现：同一个 asOf 早于最新写入时，81 行晚于 asOf）。
   * 月页读口必须传它；只有「按行取原始数据」的旁路调用点可以不传。
   */
  asOf?: string
  /** 分析侧按身份取估算时用；**日历调用点不许传 `true`**。 */
  includeEstimates?: boolean
}>): readonly StandardMonthRow[] {
  const { start, endExclusive } = monthBounds(input.month)
  const source = input.includeEstimates === true
    ? calendarStandardTablePolicy.eventsTable
    : calendarStandardTablePolicy.releasesView
  const rows = database.prepare(`select ${standardRowColumns}
    from ${source}
    where scheduled_date >= ? and scheduled_date < ?${input.asOf === undefined ? '' : ' and observed_at <= ?'}
    order by scheduled_date, scheduled_at, metric_key
    limit ?`).all(
    ...(input.asOf === undefined ? [start, endExclusive] : [start, endExclusive, input.asOf]),
    input.limit ?? 500
  ) as Record<string, unknown>[]
  return rows.map(standardMonthRowOf)
}

/**
 * **按事件键反查这一行**（2026-12-13）：读者手里只有 UUID（抽屉、解读请求），而标准表没有
 * `event_key` 这一列——UUID 是身份四段派生出来的，所以只能反向扫一遍身份四段再重算。
 *
 * 两段读：先只取四段身份（不带 JSON，3 千行也就几毫秒），命中后再按主键取整行。**不按名字猜、
 * 不按期次推月份**：派生是唯一的，扫全表与按月查得到同一个答案。
 *
 * 命中不了就是「这条事件不在标准表里」，调用方如实报 `event-unresolved`——不拿旧源的相似行顶。
 */
export function readStandardCalendarEventByKey(database: DatabaseSync, input: Readonly<{
  eventKey: string
  /** 与月读同一条：观测时刻晚于它的行，这一刻还不该存在。 */
  asOf?: string
}>): StandardMonthRow | undefined {
  const source = calendarStandardTablePolicy.releasesView
  const identities = database.prepare(`select country_code, metric_key, period_key, first_scheduled_date
    from ${source}${input.asOf === undefined ? '' : ' where observed_at <= ?'}`).all(
    ...(input.asOf === undefined ? [] : [input.asOf])
  ) as Record<string, unknown>[]
  const hit = identities.find((row) => calendarEventKeyOfIdentity({
    countryCode: String(row.country_code), metricKey: String(row.metric_key),
    periodKey: String(row.period_key), firstScheduledDate: String(row.first_scheduled_date)
  }) === input.eventKey)
  if (hit === undefined) return undefined
  const row = database.prepare(`select ${standardRowColumns} from ${source}
    where country_code = ? and metric_key = ? and period_key = ? and first_scheduled_date = ?
    ${input.asOf === undefined ? '' : 'and observed_at <= ?'}`).get(
    String(hit.country_code), String(hit.metric_key), String(hit.period_key), String(hit.first_scheduled_date),
    ...(input.asOf === undefined ? [] : [input.asOf])
  ) as Record<string, unknown> | undefined
  return row === undefined ? undefined : standardMonthRowOf(row)
}

/** 标准行要取的列：月读与「按事件键反查」共用一份，免得两处各写一遍、改一处漏一处。 */
const standardRowColumns = `country_code, metric_key, period_key, first_scheduled_date,
    scheduled_date, scheduled_at, time_precision, row_kind, status, identity_kind, source_label, source_label_en, series_id, importance_grade, event_type, release_count, release_dates_json,
    source_provider_id, source_event_id, observed_at, values_json, value_source_providers, web_backfill_json`

/** 行 → 读侧形状。**唯一一处映射**：两种取行方式走同一个函数，字段不会只在一条路上出现。 */
function standardMonthRowOf(row: Record<string, unknown>): StandardMonthRow {
  return {
    identityKey: `${String(row.country_code)}|${String(row.metric_key)}|${String(row.period_key)}|${String(row.first_scheduled_date)}`,
    countryCode: String(row.country_code), metricKey: String(row.metric_key),
    periodKey: String(row.period_key), firstScheduledDate: String(row.first_scheduled_date),
    scheduledDate: String(row.scheduled_date),
    // 老库可能留着空串：读侧同样不把它当时刻（写入口已归一，这里是历史行的一道兜底）。
    ...(typeof row.scheduled_at === 'string' && row.scheduled_at.trim() !== ''
      ? { scheduledAt: row.scheduled_at.trim() } : {}),
    timePrecision: String(row.time_precision) === 'minute' ? 'minute' as const : 'date' as const,
    rowKind: String(row.row_kind) === 'estimate' ? 'estimate' as const : 'release' as const,
    // **这一期发布过几次**（合并后仍保留）：二读/三读不显示次数，读者就会把二读当初值。
    releaseCount: Number(row.release_count ?? 1),
    ...(row.release_dates_json === null ? {} : { releaseDates: parseReleaseDates(String(row.release_dates_json)) }),
    // 写入侧存下来的「这是什么」；空值留给适配器退前缀规则（不是默认成经济指标）。
    ...(row.event_type === null ? {} : { eventType: String(row.event_type) as 'economic-indicator' | 'financial-event' | 'central-bank-activity' }),
    // 闭集从契约派生，不在读侧再写一遍字面量。
    status: (marketCalendarPublicPolicy.releaseStatuses as readonly string[]).includes(String(row.status))
      ? String(row.status) as CalendarReleaseStatus : 'unknown',
    identityKind: String(row.identity_kind) === 'source' ? 'source' as const : 'code' as const,
    ...(row.source_label === null ? {} : { sourceLabel: String(row.source_label) }),
    ...(row.source_label_en === null || row.source_label_en === undefined ? {}
      : { sourceLabelEn: String(row.source_label_en) }),
    ...(row.series_id === null || row.series_id === undefined || String(row.series_id).trim() === ''
      ? {} : { seriesId: String(row.series_id) }),
    sourceProviderId: String(row.source_provider_id), sourceEventId: String(row.source_event_id),
    // 坏 JSON 与 `values_json` 同档：上抛，不静默降级成「没有集合」。
    valueSourceProviders: readValueSourceProviders(row.value_source_providers),
    observedAt: String(row.observed_at),
    values: JSON.parse(String(row.values_json)) as Record<string, string>,
    // 坏 JSON 与 `values_json` 同档：上抛，不静默降级成「没有回补值」。
    ...(row.web_backfill_json === null || row.web_backfill_json === undefined
      ? {} : { webBackfill: parseWebBackfillJson(String(row.web_backfill_json)) }),
    // 我们判的档；**没有就不出这个字段**（未分级 ≠ 低，也不拿源给的档顶）。
    ...(row.importance_grade === null || row.importance_grade === undefined ? {}
      : { importance: String(row.importance_grade) as 'high' | 'medium' | 'low' })
  }
}

/**
 * **某个指标下一次发布**：返回下一期的期次与发布时刻，读不到就明确说「没有排期」。
 *
 * 用途：盘口共识要知道「查哪一期的盘」——查今天或上一期都会拿错盘（发布后的盘是结果，
 * 不是预期）。所以这里只回答一个问题：`asOf` 之后这个指标**最近一次**排期是什么。
 *
 * 两条边界：
 * 1. **绝不编期次**：没有排期就返回 `undefined`，让调用方说「暂无排期」。编一个期次会去查
 *    一个不存在的盘，而那个查询看起来完全正常——最难发现的一类错；
 * 2. 只读视图（`row_kind = 'release'`）：估算不是发布，不能拿它当「下一次发布」。
 */
export function readNextReleaseForMetric(database: DatabaseSync, input: Readonly<{
  metricKey: string
  asOf: string
}>): Readonly<{ period: string; releaseAt: string; timePrecision: 'minute' | 'date' }> | undefined {
  /**
   * 谓词三层，**不能一刀切比日期**（架构师 2026-11-14 抓到）：
   * 1. 日期先设下界且**含今天**——以前是 `scheduled_date > 今天` 严格大于，于是「今天 21:30 那场」
   *    在上午 10:00 被整场跳过，卡片显示「下次发布 12-10」，而事实是今晚就有一场；
   * 2. 只有日期（`scheduled_at` 为空）→ 今天就算，因为我们不知道几点，但读者需要知道「今天有」；
   * 3. 有时刻 → 同一日期上看**时刻**：今天没到点的仍算下一次，过了的不算。
   */
  const row = database.prepare(`select scheduled_date, period_key, scheduled_at, time_precision
    from ${calendarStandardTablePolicy.releasesView}
    where metric_key = ?
      and scheduled_date >= ?
      and ( scheduled_at is null
         or scheduled_date > ?
         or scheduled_at > ? )
    order by scheduled_date asc, coalesce(scheduled_at, '') asc
    limit 1`).get(
    input.metricKey,
    input.asOf.slice(0, 10),
    input.asOf.slice(0, 10),
    input.asOf
  ) as Record<string, unknown> | undefined
  if (row === undefined) return undefined
  // 形状对齐盘口现查器的入参：`{ metricKey, period, releaseAt, asOf }`。少给期次它就会查错盘，
  // 所以缺 `scheduled_at` 时用当天 00:00（**日期粒度的发布日**），不编时刻。
  // **必须一起给精度**：日期型的 `releaseAt` 是当天 00:00 的占位，不是真时刻；不给精度，
  // 下游照着它倒计时就是在编时间（「还有 3 小时」而源从没说过几点）。
  return {
    period: String(row.period_key),
    releaseAt: row.scheduled_at === null ? `${String(row.scheduled_date)}T00:00:00.000Z` : String(row.scheduled_at),
    timePrecision: String(row.time_precision) === 'minute' ? 'minute' as const : 'date' as const
  }
}
