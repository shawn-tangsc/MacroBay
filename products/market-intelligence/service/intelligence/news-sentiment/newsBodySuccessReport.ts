import { isNewsBodyUsable } from '../news-sentiment/newsDocumentExtractor'
import type { NewsDocumentRecord } from '../schema/newsSentiment'

/**
 * 按源的「抓取成功率」日报（用户 2026-12-10：目标是尽量每条都有正文，未达标要点名哪个源）。
 *
 * 口径（一处定义，日志与将来的面板都读它）：
 * - **分母**：这个源今天有多少条进了库（有采集条目才有分母，没条目不算 0%）；
 * - **分子**：正文**可用**的条数——`available` 或「偏短但够 50 字」都算，
 *   因为读者读得到、模型也能判；`failed` 与 0 字一律不算；
 * - **未达标**：可用占比 < 95%，日志里点名；全达标不点名（避免每天都喊一遍）。
 *
 * 只做统计，不触发抓取、不写库。
 */
export const NEWS_BODY_SUCCESS_TARGET = 0.95

/**
 * 日期键（**唯一一处**）：UTC 日，`YYYY-MM-DD`。
 *
 * 为什么用 UTC 而不是本地日：这一行是「今天抓得怎么样」的记账，读者看不见，按团队口径
 * （读者看不见的记账用 UTC、读者看得见的日期跟设置时区）用 UTC；更重要的是**同一个函数算两边**——
 * 「今天」与条目的 `publishedAt` 都走它，才不会出现「本地日 vs UTC 日」跨零点必然对不上的假空
 * （2026-12-11 实测每行 `sources: []`，就是这个错位）。
 *
 * 读不出时间返回 `undefined`（不猜、不拿当前时刻顶）。
 */
export function utcDayKey(iso: string | undefined): string | undefined {
  if (iso === undefined || iso === '') return undefined
  const parsed = Date.parse(iso)
  if (!Number.isFinite(parsed)) return undefined
  return new Date(parsed).toISOString().slice(0, 10)
}

export type SourceBodyStat = Readonly<{
  sourceId: string
  /** 今天进了多少条。 */
  total: number
  /** 正文可用的条数（含偏短可用）。 */
  usable: number
  /** 抓过但没拿到可用正文的条数。 */
  missing: number
  /** 失败码 → 条数（只统计不可用的那些，按码排序便于看）。 */
  failureCodes: Readonly<Record<string, number>>
  /** 可用占比；`total === 0` 时为 `undefined`（没条目 ≠ 0%）。 */
  rate?: number
}>

export type BodySuccessReport = Readonly<{
  date: string
  sources: readonly SourceBodyStat[]
  /** 未达标的源（占比 < 目标），日志里点名这些。 */
  belowTarget: readonly string[]
}>

export function summarizeBodySuccess(input: {
  date: string
  /** 今天进了库的条目（itemId → sourceId）：分母从它来。 */
  items: readonly Readonly<{ itemId: string; sourceId: string }>[]
  /** 已有的正文记录（可能没有：还没抓过）。 */
  documents: readonly NewsDocumentRecord[]
}): BodySuccessReport {
  const documentOf = new Map(input.documents.map(document => [document.itemId, document]))
  const bySource = new Map<string, { total: number; usable: number; failureCodes: Map<string, number> }>()
  for (const item of input.items) {
    const entry = bySource.get(item.sourceId) ?? { total: 0, usable: 0, failureCodes: new Map<string, number>() }
    entry.total += 1
    const document = documentOf.get(item.itemId)
    if (isNewsBodyUsable(document)) {
      entry.usable += 1
    } else {
      // 没抓过与抓失败分开记：前者是 `not-attempted`，后者用真实失败码。
      const code = document?.failureCode ?? (document === undefined ? 'not-attempted' : `${document.state}`)
      entry.failureCodes.set(code, (entry.failureCodes.get(code) ?? 0) + 1)
    }
    bySource.set(item.sourceId, entry)
  }
  const sources = [...bySource.entries()]
    .map(([sourceId, entry]) => {
      const rate = entry.total === 0 ? undefined : entry.usable / entry.total
      return {
        sourceId,
        total: entry.total,
        usable: entry.usable,
        missing: entry.total - entry.usable,
        failureCodes: Object.freeze(Object.fromEntries([...entry.failureCodes.entries()].sort((left, right) => right[1] - left[1]))),
        ...(rate === undefined ? {} : { rate })
      }
    })
    .sort((left, right) => left.sourceId.localeCompare(right.sourceId))
  return {
    date: input.date,
    sources,
    belowTarget: sources.filter(source => source.rate !== undefined && source.rate < NEWS_BODY_SUCCESS_TARGET).map(source => source.sourceId)
  }
}

/** 日报的一行日志（marker 固定，便于以后从日志回答问题）。 */
export function bodySuccessLogLine(report: BodySuccessReport): string {
  const totals = report.sources.reduce((sum, source) => ({ total: sum.total, usable: sum.usable }), { total: 0, usable: 0 })
  const overall = totals.total === 0 ? 'n/a' : `${((totals.usable / totals.total) * 100).toFixed(1)}%`
  const parts = report.sources.map(source =>
    `${source.sourceId} ${source.usable}/${source.total}` + (source.rate === undefined ? '' : ` (${(source.rate * 100).toFixed(1)}%)`))
  return `mi.news-sentiment.body-success ${report.date} overall=${overall} sources=[${parts.join('; ')}]`
    + (report.belowTarget.length === 0 ? '' : ` belowTarget=${report.belowTarget.join(',')}`)
}
