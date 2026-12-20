import type { DatabaseSync } from 'node:sqlite'

import type { MacroCalendarRevision, MacroCalendarValue } from '@capabilities/event-watch/browser'
import { macroCalendarReleaseValueMappings } from '@capabilities/event-watch/browser'
import { officialExpansionMetricKeys, officialMetricKeyOfEvent } from './marketCalendarOfficialExpansionPolicy'
import { nameByMetricKey } from '@capabilities/event-watch/browser'
import { dualWriteMeasureRows } from './marketCalendarStandardDualWrite'
import {
  calendarNumericJsonFromSourceValues, type CalendarNumericSourceValue, type CalendarNumericState
} from '@capabilities/event-watch/browser'
import { calendarNumericUnitHintForMetricKey } from '@capabilities/event-watch/browser'
import { reportWriteFailure } from './marketCalendarStandardWriteFailureReport'
import type { CalendarStandardWriteLayer } from './calendarStandardWriteLayer'
import type { CalendarReleaseStatus } from '@capabilities/event-watch/browser'

/**
 * 官方发布（Fed / BLS / BEA）也写进标准表——**先以 `source` 身份**。
 *
 * 为什么不等映射表：官方发布现在压根不在标准表里，切读侧那天 CPI、非农、FOMC 会直接消失。
 * 先按源内身份写进去，读者一条不少；等「官方发布键 → 标准码」的映射到位，
 * `promoteSourceIdentities` 按 `source_event_id` **原地转正**并与市场行合并，不用重写历史。
 *
 * 三条口径：
 * 1. 身份 = 源内发布键（`US.CPI.RELEASE.2026-M10` 这种），**不编码、不猜码**；
 * 2. `source_label` 存源的名称键（`eventNameKey`）——官方事件的标题本来就由这个键解析给读者，
 *    和 Narwhal 那些「源原文名」是同一件事：**读者看到的是源怎么叫它**；
 * 3. 状态从源的生命周期映射到闭集，认不出的落 `unknown`，**不按日期推**。
 */
/**
 * 官方期间写法 → 标准期间写法：`2026-M10` → `2026-10`，季度 `2026-Q3` 原样。
 * 这不是「算期间」，是把同一期间换一种写法——不换的话官方行和市场行永远合不成一行。
 */
export function normalizeOfficialPeriodKey(periodKey: string): string {
  const month = /^(\d{4})-M(\d{2})$/.exec(periodKey)
  return month === null ? periodKey : `${month[1]}-${month[2]}`
}

/**
 * 官方 revision 的国家码是 `US`，标准表用的是 `USA`（市场源就这么写）。
 * **不统一就永远合不成一行**：同一发布会以两个国家码各存一行，日历上看着像两条，
 * 而折叠规则也按 (国家, 指标, 期间) 分组，同样合不到一起。
 */
export function normalizeOfficialCountryCode(countryCode: string): string {
  return countryCode === 'US' ? 'USA' : countryCode
}

/** 这条官方发布对应的标准码；拼不出来就是 `undefined`（**不许猜**）。 */
export function officialMetricKeyFor(eventKey: string): string | undefined {
  const mapping = macroCalendarReleaseValueMappings.find((row) => eventKey.startsWith(row.eventKeyPrefix))
  if (mapping === undefined) return undefined
  // 码在名表里还没有条目时也不硬写进去：写进去会被当成未知码退回工作清单，读者就看不见了。
  // 这时退回源内身份——**先让读者看到**，等名称补上，转正入口会把它原地改成标准码。
  return nameByMetricKey[mapping.metricKey] === undefined ? undefined : mapping.metricKey
}

/**
 * 官方 revision 的三个值 → `numeric_json`（N2，2026-11-21）。
 *
 * **源给的 `numericValue` 优先**：官方值对象本来就带数值与单位，以前只把展示串拷进标准表，
 * 源给的高精度数被扔掉了（展示串是同一个数格式化出来的）。源只给展示串时才解析，并按该码的
 * **量纲**补单位——官方 CPI 的展示串是 `3.7`，没有百分号。
 */
function numericJsonForRevision(
  revision: MacroCalendarRevision,
  metricKey: string | undefined
): Readonly<{ json: string; state: CalendarNumericState; unparsedFields: number }> {
  const fields: Partial<Record<'actual' | 'previous' | 'consensus', CalendarNumericSourceValue>> = {}
  const values: ReadonlyArray<readonly ['actual' | 'previous' | 'consensus', MacroCalendarValue | undefined]> = [
    ['actual', revision.actual], ['previous', revision.previous], ['consensus', revision.consensus]
  ]
  for (const [field, value] of values) {
    if (value === undefined) continue
    fields[field] = {
      displayValue: value.displayValue,
      ...(value.numericValue === undefined ? {} : { numericValue: value.numericValue }),
      ...(value.unit === undefined ? {} : { unit: value.unit })
    }
  }
  const hint = calendarNumericUnitHintForMetricKey(metricKey)
  const built = calendarNumericJsonFromSourceValues(fields, hint === undefined ? undefined : { unit: hint })
  return { json: built.json, state: built.state, unparsedFields: built.unparsedFields }
}

export function officialLifecycleToReleaseStatus(state: MacroCalendarRevision['lifecycleState']): CalendarReleaseStatus {
  return state === 'released' ? 'published' : state === 'scheduled' ? 'scheduled' : state === 'cancelled' ? 'cancelled' : 'unknown'
}

/** 一个码属于哪一族发布：`US.CORE_PCE.SA.YOY` → `US.CORE_PCE`。 */
const releaseFamilyOfMetricKey = (metricKey: string): string => metricKey.split('.').slice(0, 2).join('.')

/**
 * **兄弟行写自己那一族的源内发布键**，不继承主行的。
 *
 * 一个事件键只属于一条序列：`US.PCE.2026-10` 是整体 PCE 的发布，核心 PCE 是另一条
 * （BEA 分开发布，键是 `US.CORE_PCE.2026-10`）。展开时沿用主行键，修订表里就会出现
 * 「核心那一行挂着整体的键」，按 `source_event_id` 追账会串到另一条序列
 * （宏观事件分析师 2026-11-27 在 `mi_calendar_value_revisions` 上量到）。
 *
 * 规则只有一条：前缀取该码所属那一族的官方发布映射，尾巴照抄主行键——**不发明格式**。
 * 拼不出同族前缀（例如 GDP 的 nowcast 码）就沿用主行键：宁可共用，不编一个不存在的发布。
 */
function siblingSourceEventId(metricKey: string, parentEventKey: string): string {
  const family = releaseFamilyOfMetricKey(metricKey)
  const mapping = macroCalendarReleaseValueMappings.find((candidate) => releaseFamilyOfMetricKey(candidate.metricKey) === family)
  if (mapping === undefined) return parentEventKey
  // 最长前缀优先：`US.GDP` 与将来可能出现的 `US.GDP_X` 不能靠数组顺序碰运气。
  const parentMapping = [...macroCalendarReleaseValueMappings]
    .sort((left, right) => right.eventKeyPrefix.length - left.eventKeyPrefix.length)
    .find((candidate) => parentEventKey.startsWith(`${candidate.eventKeyPrefix}.`))
  if (parentMapping === undefined) return parentEventKey
  const tail = parentEventKey.slice(parentMapping.eventKeyPrefix.length + 1)
  return tail === '' ? parentEventKey : `${mapping.eventKeyPrefix}.${tail}`
}

/** 一次官方月查询的结果 → 标准表的行（一家源一批，身份各算各的）。 */
export function officialRevisionsToSourceRows(revisions: readonly MacroCalendarRevision[]) {
  const rows = revisions.flatMap((revision) => {
    const metricKey = officialMetricKeyFor(revision.eventKey)
    const period = metricKey === undefined ? revision.periodKey : normalizeOfficialPeriodKey(revision.periodKey)
    const numeric = numericJsonForRevision(revision, metricKey)
    const row = {
    kind: 'event' as const,
    identityKind: metricKey === undefined ? 'source' as const : 'code' as const,
    status: officialLifecycleToReleaseStatus(revision.lifecycleState),
    sourceLabel: revision.eventNameKey,
    // 官方的 revision 自己带重要性（今天恒 high），照搬，不在这里另判。
    importance: revision.importance,
    countryCode: normalizeOfficialCountryCode(revision.countryCode),
    metricKey: metricKey ?? revision.eventKey,
    periodKey: period,
    scheduledDate: revision.scheduledDate,
    ...(revision.scheduledAt === undefined ? {} : { scheduledAt: revision.scheduledAt }),
    timePrecision: revision.scheduledAt === undefined ? 'date' as const : 'minute' as const,
    sourceEventId: revision.eventKey,
    // 数值列：源给的数优先（见 `numericJsonForRevision`）；展示串一个字节不动。
    numericJson: numeric.json,
    // 「这一行几个值解析不出」：写入汇总按值计，**dualWrite 只取它认识的字段**，这个计数不进库。
    numericUnparsedFields: numeric.unparsedFields,
    /**
     * **数据自身的观测时刻**（Chief 2026-11-21）：官方链的写入时刻永远是「现在」，
     * 不带上这一列，覆盖门就退化成「谁晚写谁赢」——一份三天前的官方数据今天写进来会盖掉
     * 市场刚拿到的新值。用 revision 自报的 `detected_at`，它是这条数据被看到的时间。
     */
    dataObservedAt: revision.detectedAt,
    ...(revision.previous === undefined ? {} : { previous: revision.previous.displayValue }),
    ...(revision.consensus === undefined ? {} : { consensus: revision.consensus.displayValue }),
    ...(revision.actual === undefined ? {} : { actual: revision.actual.displayValue })
    }
    if (metricKey === undefined) return [row]
    // **按发布组展开**：一次发布给一组身份共享日期。只有自己这一行带值，兄弟行值空。
    const siblings = officialExpansionMetricKeys(metricKey)
      .filter((code) => code !== metricKey)
      .map((code) => {
        const hint = calendarNumericUnitHintForMetricKey(code)
        return { ...row, metricKey: code, periodKey: period, scheduledAt: row.scheduledAt,
          // 兄弟行用自己的发布键，不继承主行的（见 `siblingSourceEventId`）。
          sourceEventId: siblingSourceEventId(code, revision.eventKey),
          previous: undefined, consensus: undefined, actual: undefined,
          // 兄弟行没有值：数值列落 `missing`（源没给），不许复制主行的数与单位。
          numericJson: calendarNumericJsonFromSourceValues({}, hint === undefined ? undefined : { unit: hint }).json,
          numericUnparsedFields: 0 }
      })
    return [row, ...siblings]
  })
  return rows
}

/**
 * 按源分批写：一条 revision 一个身份；同一批里同一家源一个 `providerId`。
 * 返回写入条数与失败条数（失败不拖停别的源）。
 */
export function writeOfficialSourceRows(database: DatabaseSync, input: Readonly<{
  revisions: readonly MacroCalendarRevision[]
  observedAt: string
  parserVersion: string
  onError?: (message: string) => void
}>): Readonly<{ written: number; failed: number; numericUnparsed: number; skippedUnchanged: number }> {
  const byProvider = new Map<string, ReturnType<typeof officialRevisionsToSourceRows>>()
  for (const revision of input.revisions) {
    const rows = byProvider.get(revision.providerId) ?? []
    rows.push(...officialRevisionsToSourceRows([revision]))
    byProvider.set(revision.providerId, rows)
  }
  let written = 0
  let failed = 0
  let numericUnparsed = 0
  let skippedUnchanged = 0
  for (const [providerId, rows] of byProvider) {
    if (rows.length === 0) continue
    const counts = dualWriteMeasureRows(database, {
      providerId, parserVersion: input.parserVersion, observedAt: input.observedAt, rows
    }, input.onError === undefined ? undefined : { onError: input.onError })
    written += counts.written
    failed += counts.failed
    // 同一身份这一批里出现多次、内容一字不差：只写第一次，其余算空写（不改这一批的语义）。
    skippedUnchanged += counts.skippedUnchanged
    // 「展示串在、解析不出」按轮计数（方案 §3.2）：这是我们的问题，不能混进「源没给值」。
    // 按**值**计：一行三个值分别计，半截行也看得见（行上那个计数由行构造时给出）。
    numericUnparsed += rows.reduce((sum, row) => sum + (row.numericUnparsedFields ?? 0), 0)
  }
  return { written, failed, numericUnparsed, skippedUnchanged }
}

/**
 * 把官方（Fed/BLS/BEA）某几个月写进标准表：**启动时跑一次**，之后每次官方发布刷新完也可以再跑。
 *
 * 为什么不挂在 Narwhal 采集里：官方与市场是两条采集线，谁先跑谁后跑不该决定读者看到什么。
 * 这里按「月份」读仓库的**当前有效版本**（`listEffectiveMonthAsOf`），幂等写法：同一发布键
 * 再写就是更新，不新增行。
 */
export function syncOfficialStandardRows(database: DatabaseSync, input: Readonly<{
  listEffectiveMonthAsOf: (query: { monthStart: string; monthEndExclusive: string; asOf: string; limit: number }) => MacroCalendarRevision[]
  months: readonly string[]
  asOf: string
  parserVersion: string
  limit?: number
  onError?: (message: string) => void
  /** 写入层（用户 2026-11-19）：成功与失败都记一笔，与采集健康正交。 */
  writeLayer?: Pick<CalendarStandardWriteLayer, 'recordAttempt'>
  log?: (level: 'warn', event: string, fields?: Record<string, unknown>) => void
}>): Readonly<{ revisions: number; written: number; failed: number; numericUnparsed: number
  skippedUnchanged: number }> {
  let revisions = 0
  let written = 0
  let failed = 0
  let numericUnparsed = 0
  let skippedUnchanged = 0
  for (const month of input.months) {
    const monthStart = `${month}-01T00:00:00.000Z`
    const monthEndExclusive = `${nextMonthKey(month)}-01T00:00:00.000Z`
    const rows = input.listEffectiveMonthAsOf({ monthStart, monthEndExclusive, asOf: input.asOf,
      limit: input.limit ?? 200 })
    revisions += rows.length
    const counts = writeOfficialSourceRows(database, { revisions: rows, observedAt: input.asOf,
      parserVersion: input.parserVersion, ...(input.onError === undefined ? {} : { onError: input.onError }) })
    written += counts.written
    failed += counts.failed
    numericUnparsed += counts.numericUnparsed
    skippedUnchanged += counts.skippedUnchanged
    // **两个写入点共用同一处**（`reportWriteFailure`）：provider 取这一批第一个 revision 的来源
    // （官方行按来源分批复写，一批里不会混源；真混了也只会记到第一个来源上，不编第二个）。
    reportWriteFailure(input.writeLayer, input.log, String(rows[0]?.providerId ?? 'official-standard-rows'),
      counts, input.asOf)
  }
  return { revisions, written, failed, numericUnparsed, skippedUnchanged }
}

function nextMonthKey(month: string): string {
  const [year, monthNumber] = month.split('-').map(Number)
  const date = new Date(Date.UTC(year!, (monthNumber ?? 1) - 1, 1))
  date.setUTCMonth(date.getUTCMonth() + 1)
  return date.toISOString().slice(0, 7)
}
