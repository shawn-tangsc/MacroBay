import type { DatabaseSync } from 'node:sqlite'

import {
  assessMarketCalendarSurprise, exceedsSurpriseTrigger, marketCalendarSurprisePolicy
} from '@capabilities/event-watch/browser'
import {
  createMarketCalendarAnalysisDueTable, marketCalendarAnalysisReleaseKey,
  type MarketCalendarAnalysisDueRow, type MarketCalendarAnalysisTriggerBasis
} from './marketCalendarAnalysisDueTable'
import {
  marketCalendarReleaseGroupByMetricKey, marketCalendarReleaseGroupPrimary, tierOfMetricKey
} from '@capabilities/event-watch/browser'
import { calendarImportanceGradeForRow } from '@capabilities/event-watch/browser'
import { calendarStandardTablePolicy } from '@capabilities/event-watch/browser'

/**
 * 日历发布分析的**写入口**（口径 §3.6；扫描与入队在另一线，见 `marketCalendarAnalysisDueTable`）。
 *
 * 为什么写在这里、而不是「发布时直接调分析」：发布那一刻只有读数、没有市场反应，开跑必须推到
 * 发布后 15 分钟；而平台没有「到点跑一次」的触发器（只有手动/启动/间隔/cron/事件），所以只能
 * 发布时把两行落进待跑表，由一分钟扫描到点入队。重启不丢、时间轴当场就有这行。
 *
 * 三条边界：
 * 1. **两行一起写**（initial + review），`due_at` 由发布时刻算出来；`insert or ignore`，
 *    重复采集不改历史。
 * 2. **同场多码合并成一次发布**：身份取发布组，不取码——否则 CPI 一场会出四条、三张卡一个月出十几条。
 *    `release_key = 发布事件键 | 期次 | 首发布日`，三段缺一不写（见 `marketCalendarAnalysisReleaseKey`）。
 * 3. **触发范围按已定口径**：一级 12 个码与 FOMC 发布即触发（不看偏离）；其余看偏离——
 *    百分比按 pp、裸数按相对偏离，判据复用 `exceedsSurpriseTrigger`，不在这里另立阈值。
 */

export const releaseAnalysisTriggerPolicy = Object.freeze({
  version: 'marketCalendarReleaseAnalysisTriggerPolicy.v1',
  /**
   * FOMC 是事件键，不在指标码表里（`US.FOMC.YYYY-MM-DD` 这类）。它没有指标码可判，
   * 所以只能按事件键认；认不错的地方在于 `FOMC` 必须是独立的一段，不能是别的词的一部分。
   */
  fomcEventKeyPattern: /(^|\.)FOMC(\.|$)/i,
  reasonCodes: Object.freeze({
    tierOne: 'tier-one-release',
    fomc: 'fomc-release',
    surprise: 'surprise-above-threshold',
    belowThreshold: 'below-threshold',
    noComparableValues: 'no-comparable-values',
    importanceBelowHigh: 'importance-below-high'
  })
})

export type ReleaseAnalysisTriggerDecision = Readonly<{
  schedule: boolean
  reasonCode: string
  /**
   * 判定那一刻用的门槛与读数**原样带走**（Chief 2026-11-28）：只放数字，口径由键名表达。
   * 一级发布与 FOMC 没有门槛可比，就不带——不编一组数出来假装过了线。
   */
  triggerBasis?: MarketCalendarAnalysisTriggerBasis
}>

/**
 * 这一场发布该不该跑（用户 2026-12-03 定死）：
 * - **一级**（12 个指标码）：发布即触发，不看偏离；FOMC 同理；
 * - **二级**：**偏离超阈值才触发**，但**不看「重要性判为高」**（这是与旧口径唯一的差别）；
 * - **其余（三级及以下）**：重要性判为高 **且** 偏离超阈值才触发（现状不变）。
 *
 * 同一场发布的多个指标码（CPI 年率/月率、核心）在**组键**那一层按发布身份合并，只解读一次。
 */
export function decideReleaseAnalysisTrigger(input: Readonly<{
  eventKey: string
  metricKeys: readonly string[]
  /** 主测度的读数（保留给调用方；闸门现在按 `measures` 逐个判）。 */
  actual?: string
  consensus?: string
  /** 这场发布里的全部测度：任一测度过线就排（用户 2026-12-10 成屋销售那一场）。 */
  measures?: readonly LandedReleaseMeasure[]
  /** 这场发布的最高重要性档（用户 2026-12-03：三级及以下要「重要性判为高」）。 */
  importance?: 'high' | 'medium' | 'low'
}>): ReleaseAnalysisTriggerDecision {
  if (input.metricKeys.some((metricKey) => tierOfMetricKey(metricKey) === 1)) {
    return { schedule: true, reasonCode: releaseAnalysisTriggerPolicy.reasonCodes.tierOne }
  }
  if (releaseAnalysisTriggerPolicy.fomcEventKeyPattern.test(input.eventKey)) {
    return { schedule: true, reasonCode: releaseAnalysisTriggerPolicy.reasonCodes.fomc }
  }
  // 二级不进这道闸（用户 2026-12-03）：二级只要偏离过线就解读，不看重要性。
  const tierTwo = input.metricKeys.some((metricKey) => tierOfMetricKey(metricKey) === 2)
  if (!tierTwo && input.importance !== 'high') {
    return { schedule: false, reasonCode: releaseAnalysisTriggerPolicy.reasonCodes.importanceBelowHigh }
  }
  /**
   * **一组里的任一测度过线就排**（用户 2026-12-10：成屋销售 COUNT 相对 4.38% 没到 5%，
   * 而同一场的 MOM 低 4.2 个百分点——只看主测度就漏了整场）。
   *
   * 每个测度用同一套阈值口径（`exceedsSurpriseTrigger`），先到先得（按主测度在前、其余按码排序），
   * `triggerBasis` 记下**是哪个测度、哪个口径**过的线。
   */
  const measures = input.measures !== undefined && input.measures.length > 0
    ? input.measures
    : [{ metricKey: input.metricKeys[0] ?? '', ...(input.actual === undefined ? {} : { actual: input.actual }), ...(input.consensus === undefined ? {} : { consensus: input.consensus }) }]
  let comparable = 0
  for (const measure of measures) {
    if (measure.actual === undefined || measure.consensus === undefined) continue
    comparable += 1
    const assessment = assessMarketCalendarSurprise(
      { displayValue: measure.actual }, { displayValue: measure.consensus })
    if (!exceedsSurpriseTrigger(assessment)) continue
    const basis = triggerBasisOf(assessment, measure.metricKey)
    return { schedule: true, reasonCode: releaseAnalysisTriggerPolicy.reasonCodes.surprise, ...(basis === undefined ? {} : { triggerBasis: basis }) }
  }
  return {
    schedule: false,
    reasonCode: comparable === 0
      ? releaseAnalysisTriggerPolicy.reasonCodes.noComparableValues
      : releaseAnalysisTriggerPolicy.reasonCodes.belowThreshold
  }
}

/**
 * 这一次用的是哪一对数：百分比口径记 pp，裸数口径记相对比例（与 policy 里那个 0.05 同一口径）。
 * 记的是**判定时的常量**，不是显示时再读一遍代码。
 */
function triggerBasisOf(
  assessment: ReturnType<typeof assessMarketCalendarSurprise>,
  measureMetricKey: string
): MarketCalendarAnalysisTriggerBasis | undefined {
  if (assessment.presentation?.unit === 'pp') {
    return {
      measureMetricKey,
      thresholdPp: marketCalendarSurprisePolicy.trigger.percentPoints,
      observedPp: Math.abs(assessment.absoluteDifference ?? 0)
    }
  }
  if (assessment.presentation?.unit === 'relative-percent' && assessment.relativeDifferencePercent !== null) {
    return {
      measureMetricKey,
      thresholdRelativeFraction: marketCalendarSurprisePolicy.trigger.relativeFraction,
      observedRelativeFraction: Math.abs(assessment.relativeDifferencePercent) / 100
    }
  }
  return undefined
}

/** 一场发布里的一个测度（COUNT / MOM / YOY…）：闸门要逐个判，只看主测度会漏。 */
export type LandedReleaseMeasure = Readonly<{
  metricKey: string
  actual?: string
  consensus?: string
}>

export type LandedRelease = Readonly<{
  /** 发布事件键（同一场发布的多个码共用一条）。 */
  eventKey: string
  periodKey: string
  firstScheduledDate: string
  /** 发布时刻（UTC ISO）：两行的 `due_at` 都由它算出来。 */
  releasedAt: string
  /** 同一场发布里的全部指标码；事件类发布（FOMC）为空数组。 */
  metricKeys: readonly string[]
  /** 主测度的读数（保留给调用方；闸门现在按 `measures` 逐个判）。 */
  actual?: string
  consensus?: string
  /** 这场发布里的全部测度：任一测度过线就排（用户 2026-12-10 成屋销售那一场）。 */
  measures?: readonly LandedReleaseMeasure[]
  /** 这场发布的最高重要性档（用户 2026-12-03：三级及以下要「重要性判为高」）。 */
  importance?: 'high' | 'medium' | 'low'
}>

export type ReleaseAnalysisScheduleOutcome = Readonly<{
  state: 'scheduled' | 'not-triggered'
  releaseKey: string
  reasonCode: string
  rows: readonly MarketCalendarAnalysisDueRow[]
}>

/**
 * 单场发布落表：身份不全抛错（不拼一个不完整的身份），判定不过就不写。
 *
 * `database` 是**分析库**（待跑表住那里）；发布读数不经过它——那是调用方从日历库读好之后传进来的
 * `release`。两个库不是同一个文件，混用会各建一张空表：写进去的行扫描方永远读不到。
 */
export function scheduleReleaseAnalysisOnLanding(analysisDatabase: DatabaseSync, input: Readonly<{
  release: LandedRelease
}>): ReleaseAnalysisScheduleOutcome {
  const { release } = input
  const releaseKey = marketCalendarAnalysisReleaseKey({
    eventKey: release.eventKey, periodKey: release.periodKey, firstScheduledDate: release.firstScheduledDate
  })
  const decision = decideReleaseAnalysisTrigger({
    eventKey: release.eventKey, metricKeys: release.metricKeys,
    ...(release.importance === undefined ? {} : { importance: release.importance }),
    ...(release.actual === undefined ? {} : { actual: release.actual }),
    ...(release.consensus === undefined ? {} : { consensus: release.consensus }),
    ...(release.measures === undefined ? {} : { measures: release.measures })
  })
  if (!decision.schedule) {
    return { state: 'not-triggered', releaseKey, reasonCode: decision.reasonCode, rows: [] }
  }
  const table = createMarketCalendarAnalysisDueTable(analysisDatabase)
  const rows = table.insertRelease({
    releaseKey, releasedAt: release.releasedAt,
    ...(decision.triggerBasis === undefined ? {} : { triggerBasis: decision.triggerBasis })
  })
  return { state: 'scheduled', releaseKey, reasonCode: decision.reasonCode, rows }
}

export type LandedReleaseScheduleReport = Readonly<{
  /** 候选发布数（按发布组合并之后）。 */
  scanned: number
  /** 这一趟真的写进去的发布数。 */
  scheduled: number
  /** 之前已经写过、这一趟被 `insert or ignore` 挡住的发布数。 */
  alreadyScheduled: number
  /** 判定不过（不是一级、也不是 FOMC、偏离没到线）。 */
  notTriggered: number
  /** 身份不全的发布数：不猜、不写，计数上报。 */
  incomplete: number
  /**
   * 按**原因码**分组计数（Chief 2026-12-08）。
   *
   * 只报一个 `notTriggered` 总数，事后分不清卡在 `importance-below-high`（口径本来就不该跑）还是
   * `below-threshold` / `no-comparable-values`（读数判不出来，值得查）。两者对读者的意思完全不同：
   * 一个是「今天没什么大事」，一个是「我们没判出来」。
   */
  reasonCodes: Readonly<Record<string, number>>
}>

type StandardReleaseRow = Readonly<{
  metric_key: string
  country_code: string
  period_key: string
  first_scheduled_date: string
  scheduled_date: string
  scheduled_at: string | null
  time_precision: string
  source_event_id: string | null
  data_observed_at: string | null
  observed_at: string
  values_json: string
}>

/**
 * **刷新落地之后**：把「这个发布日刚落地的那几场发布」写进待跑表。
 *
 * 范围按发布日收窄（默认只看 `today`），不扫全表：2021→2027 的官方历史有几千行，
 * 全表扫等于把每一天都当成今天，长出一批永远不该存在的待跑行。
 *
 * **「落地」的判据是有实际值、且没被取消**，不是 `status = 'published'`：市场源写进来的行
 * 常常是 `status = 'unknown'` 却已经带 actual（真库实测：0xrouter 那一批全是 unknown），
 * 按状态筛会把刚发布的整批漏掉——那正是「静默没跑」的另一种形态。
 *
 * 一场发布 = 一个发布组 + 一个期次 + 一个首发布日；行上的码各不相同，身份必须取组。
 * 事件键取**主测度那一行**的源内发布键（发布组已经有主测度，见 `marketCalendarReleaseGroupPrimary`）：
 * 同组不同码的 `source_event_id` 本来就不同（核心 PCE 与整体 PCE 是两条发布），
 * 拿「第一行」当身份会让结果取决于读出来的顺序。
 */
export function scheduleLandedReleaseAnalysis(calendarDatabase: DatabaseSync, input: Readonly<{
  /**
   * **分析库**的连接：待跑表住那里（扫描方也读那里）。
   *
   * 必须与 `calendarDatabase` 分开传：这一个函数既读日历标准表、又写待跑表，而两张表在两个库里。
   * 省略时退回 `calendarDatabase`（老用例与离线脚本不受影响），生产必须传。
   */
  analysisDatabase?: DatabaseSync
  /** 只扫这个发布日（含）之后的发布；不给就不写（调用方必须明说范围）。 */
  sinceDate?: string
  /** 当前日期（UTC `YYYY-MM-DD`），只用来推 `sinceDate`。 */
  today?: string
  /** 单场发布落表的口子；用例注入用，生产不传。 */
  schedule?: (release: LandedRelease) => ReleaseAnalysisScheduleOutcome
}>): LandedReleaseScheduleReport {
  const today = input.today ?? new Date().toISOString().slice(0, 10)
  const sinceDate = input.sinceDate ?? today
  const analysisDatabase = input.analysisDatabase ?? calendarDatabase
  const rows = calendarDatabase.prepare(`select metric_key, country_code, period_key, first_scheduled_date, scheduled_date,
      scheduled_at, time_precision, source_event_id, data_observed_at, observed_at, values_json
    from ${calendarStandardTablePolicy.eventsTable}
    where row_kind = 'release' and status <> 'cancelled' and scheduled_date >= ?
      and json_valid(values_json)
      and json_extract(values_json, '$.actual') is not null
      and trim(cast(json_extract(values_json, '$.actual') as text)) <> ''
    order by scheduled_date, metric_key`).all(sinceDate) as unknown as readonly StandardReleaseRow[]
  const groups = new Map<string, StandardReleaseRow[]>()
  for (const row of rows) {
    const group = marketCalendarReleaseGroupByMetricKey[row.metric_key] ?? row.metric_key
    const key = `${group}|${row.period_key}|${row.first_scheduled_date}`
    const bucket = groups.get(key)
    if (bucket === undefined) groups.set(key, [row])
    else bucket.push(row)
  }
  const schedule = input.schedule ?? ((release: LandedRelease) =>
    scheduleReleaseAnalysisOnLanding(analysisDatabase, { release }))
  let scheduled = 0
  let alreadyScheduled = 0
  let notTriggered = 0
  let incomplete = 0
  const reasonCodes: Record<string, number> = {}
  for (const bucket of groups.values()) {
    const release = toLandedRelease(bucket)
    if (release === undefined) { incomplete += 1; continue }
    const table = createMarketCalendarAnalysisDueTable(analysisDatabase)
    let existed = false
    let outcome: ReleaseAnalysisScheduleOutcome
    try {
      // 身份拼得出来才算写过没有：拼不出来（缺期次等）就是身份不明，计数后跳过——
      // 一个残缺的 key 不该把整批发布带走，也不该悄悄变成「没触发」。
      const releaseKey = marketCalendarAnalysisReleaseKey({
        eventKey: release.eventKey, periodKey: release.periodKey, firstScheduledDate: release.firstScheduledDate
      })
      existed = table.read(releaseKey, 'initial') !== undefined
      outcome = schedule(release)
    } catch {
      incomplete += 1
      continue
    }
    reasonCodes[outcome.reasonCode] = (reasonCodes[outcome.reasonCode] ?? 0) + 1
    if (outcome.state === 'not-triggered') notTriggered += 1
    else if (existed) alreadyScheduled += 1
    else scheduled += 1
  }
  return { scanned: groups.size, scheduled, alreadyScheduled, notTriggered, incomplete, reasonCodes }
}

/** 一组行 → 一场发布；身份或时刻读不出来就返回 `undefined`（调用方计数，不猜）。 */
/** 这一场发布的最高重要性档：任一个码判为高就是高（与列表/要求一致）。 */
function highestImportanceOf(bucket: readonly StandardReleaseRow[]): 'high' | 'medium' | 'low' | undefined {
  for (const grade of ['high', 'medium', 'low'] as const) {
    if (bucket.some((row) => calendarImportanceGradeForRow({ countryCode: row.country_code, metricKey: row.metric_key }) === grade)) {
      return grade
    }
  }
  return undefined
}

function toLandedRelease(bucket: readonly StandardReleaseRow[]): LandedRelease | undefined {
  const first = bucket[0]
  if (first === undefined) return undefined
  const group = marketCalendarReleaseGroupByMetricKey[first.metric_key] ?? first.metric_key
  const primaryKey = marketCalendarReleaseGroupPrimary[group] ?? first.metric_key
  const primary = bucket.find((row) => row.metric_key === primaryKey) ?? first
  const eventKey = (primary.source_event_id ?? '').trim()
  if (eventKey === '') return undefined
  const releasedAt = releaseInstantOf(primary)
  if (releasedAt === undefined) return undefined
  const values = safeValues(primary.values_json)
  return {
    eventKey,
    periodKey: primary.period_key,
    firstScheduledDate: primary.first_scheduled_date,
    releasedAt,
    metricKeys: bucket.map((row) => row.metric_key),
    measures: bucket.map((row) => {
      const measure = safeValues(row.values_json)
      return { metricKey: row.metric_key, ...(measure.actual === undefined ? {} : { actual: measure.actual }), ...(measure.consensus === undefined ? {} : { consensus: measure.consensus }) }
    }),
    ...(highestImportanceOf(bucket) === undefined ? {} : { importance: highestImportanceOf(bucket)! }),
    ...(values.actual === undefined ? {} : { actual: values.actual }),
    ...(values.consensus === undefined ? {} : { consensus: values.consensus })
  }
}

/**
 * 发布时刻：有分钟精度就用源给的时刻，否则退「数据自身的观测时刻」。
 *
 * 不拿写入时刻顶替：一次补采会把整月的历史读回来，用写入时刻算出来的 `due_at` 是假的。
 */
function releaseInstantOf(row: StandardReleaseRow): string | undefined {
  if (row.time_precision === 'minute' && row.scheduled_at !== null) {
    return Number.isFinite(Date.parse(row.scheduled_at)) ? row.scheduled_at : undefined
  }
  const observed = row.data_observed_at ?? row.observed_at
  return Number.isFinite(Date.parse(observed)) ? observed : undefined
}

function safeValues(valuesJson: string): Readonly<{ actual?: string; consensus?: string }> {
  try {
    const parsed = JSON.parse(valuesJson) as Record<string, unknown>
    const read = (field: string): string | undefined => {
      const value = parsed[field]
      return typeof value === 'string' && value.trim() !== '' ? value : undefined
    }
    return {
      ...(read('actual') === undefined ? {} : { actual: read('actual')! }),
      ...(read('consensus') === undefined ? {} : { consensus: read('consensus')! })
    }
  } catch { return {} }
}