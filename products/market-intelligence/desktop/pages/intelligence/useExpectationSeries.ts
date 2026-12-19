import { useMemo } from 'react'

import type { PolicyPathOutcome } from '@capabilities/macro-research/browser'

import { metricConceptOf } from '@capabilities/macro-research/browser'

import type { PolicyPathReading } from '../../../service/intelligence/policy-path/policyPathQueryService'
import {
  expectationBp, expectationEventMoves, matchedRelevantConcept
} from '@capabilities/macro-research/browser'
import type { ExpectationChartText, ExpectationPoint } from './ExpectationChart'
import type { MacroIndicatorDrawerText } from './macroIndicatorDrawerText'
import { expectationChartCopy } from './expectationChartCopy'

/**
 * 期望曲线的输入：**只吃读数与事件**，与容器宽高无关。
 *
 * 抽屉与看板首页两处都要这张图，曲线公式只有一条（契约 `expectationBp`）、事件标注规则也只有一条
 * （`expectationEventMoves`：±15 分钟窗口、同窗不归因、最多 5 条）。这里把「序列 → 点」与
 * 「事件 → 短名标注」搬出来，两处共用同一份，不在各自文件里再写一遍。
 */
export type ExpectationSeriesEvent = Readonly<{
  at: string; label: string; eventNameKey?: string; measureKeys?: readonly string[]; seriesId?: string
}>

/**
 * 一条会议序列：`meetingDate` 是它自己的会议日期（不是「下次会议」）。
 *
 * 两场并行采集之后（`09179c8d2`），这一场还在交易时下一场已经有序列，所以图上两条线各有自己的
 * 会议日期，图例按各自日期写，不许拿同一个日期顶两条。
 */
export type ExpectationMeetingSeries = Readonly<{
  meetingDate: string
  points: readonly ExpectationPoint[]
}>

export type ExpectationSeries = Readonly<{
  points: readonly ExpectationPoint[]
  /** 当前定价会议的日期：图例与换会竖线都读它，CR 里不再另算一次。 */
  currentMeetingDate?: string
  /** 下一场会议自己的序列；缺席 = 源侧还没开这一场的市场，图上只有一条线。 */
  following?: ExpectationMeetingSeries
  latestBp?: number
  /** 24 小时变化（bp）；`undefined` = 没有可比的历史，不是 0。 */
  delta?: number
  /** 序列被截断时覆盖的天数。 */
  truncatedDays?: number
  eventMarks: ReturnType<typeof expectationEventMoves>
}>

/**
 * 图自己的那套文案：抽屉与看板两处**共用这一份**——各写一遍，迟早有一处漏键（这次加两场图例就是）。
 * 档位短名仍由政策卡那份词表给（`shortOutcomes`），这里不另写。
 */
export function expectationChartText(
  text: MacroIndicatorDrawerText,
  shortOutcomes: Readonly<Record<PolicyPathOutcome, string>>,
  locale: 'zh-CN' | 'en-US'
): ExpectationChartText {
  const copy = expectationChartCopy[locale]
  return {
    aria: text.chartAria,
    outcomes: shortOutcomes,
    expectation: text.panelExpectation,
    vsYesterday: text.panelVsYesterday,
    flat: text.panelFlat,
    noHistory: text.rateNoHistory,
    legendCurrent: text.rateLegendCurrent,
    legendFollowing: text.rateLegendFollowing,
    seriesNote: text.rateSeriesNote,
    seriesNoteNarrow: text.rateSeriesNoteNarrow,
    seriesGapNote: copy.seriesGapNote,
    seriesGapNoteNarrow: copy.seriesGapNoteNarrow,
    justOpened: text.rateJustOpened,
    notComparable: text.rateNotComparable
  }
}

/**
 * 「较上一日」那一句。三种边界各说各的（界面设计 2026-12-10 签字）：
 * - 有基准：按差值说涨/跌/持平；
 * - 没有基准、但这一场点数 < 3：说「这一场盘口刚开市，还没有可比的历史」；
 * - 没有基准、点数 ≥ 3：**什么都不说**——曲线自己已经把这段历史画出来了，
 *   再说「无历史可比」是自相矛盾（而且读不到要走进错误态，不许拿这句话顶）。
 */
export function comparisonTextOf(
  series: Readonly<{ points: readonly ExpectationPoint[]; delta?: number }>,
  text: MacroIndicatorDrawerText
): string | undefined {
  const delta = series.delta
  if (delta !== undefined) {
    return Math.abs(delta) < 0.05
      ? text.rateFlat
      : (delta > 0 ? text.rateDeltaUp : text.rateDeltaDown).replace('{value}', Math.abs(delta).toFixed(1))
  }
  return series.points.length < 3 ? text.rateNotComparable : undefined
}

export function useExpectationSeries(
  policyReading: PolicyPathReading | undefined,
  releaseEvents: readonly ExpectationSeriesEvent[] | undefined,
  text: MacroIndicatorDrawerText
): ExpectationSeries {
  const points = useMemo<readonly ExpectationPoint[]>(() => {
    const series = policyReading?.probability?.series
    if (!series) return []
    return series.flatMap((point) => {
      const bp = expectationBp(point.values)
      return Number.isFinite(bp) ? [{ at: point.at, bp, values: point.values }] : []
    })
  }, [policyReading])
  const eventMarks = useMemo(() => {
    const series = policyReading?.probability?.series
    if (!series || !releaseEvents?.length) return []
    const named = releaseEvents.map((event) => ({ ...event, label: shortEventLabel(event, text) }))
    return expectationEventMoves(series, named)
  }, [policyReading, releaseEvents, text])
  const truncatedDays = policyReading?.probability?.seriesTruncated && points.length > 1
    ? Math.max(1, Math.ceil((Date.parse(points[points.length - 1]!.at) - Date.parse(points[0]!.at)) / 86_400_000))
    : undefined
  const following = useMemo<ExpectationMeetingSeries | undefined>(() => {
    const series = policyReading?.followingMeeting
    if (!series) return undefined
    const followingPoints = series.probability.series?.flatMap((point) => {
      const bp = expectationBp(point.values)
      return Number.isFinite(bp) ? [{ at: point.at, bp, values: point.values }] : []
    }) ?? []
    return followingPoints.length === 0 ? undefined : { meetingDate: series.meetingDate, points: followingPoints }
  }, [policyReading])
  return {
    points,
    ...(policyReading?.meetingDate === undefined ? {} : { currentMeetingDate: policyReading.meetingDate }),
    ...(following === undefined ? {} : { following }),
    ...(points[points.length - 1]?.bp === undefined ? {} : { latestBp: points[points.length - 1]!.bp }),
    ...(policyReading?.probability?.expectationChange24hBp === undefined ? {} : { delta: policyReading.probability.expectationChange24hBp }),
    ...(truncatedDays === undefined ? {} : { truncatedDays }),
    eventMarks
  }
}

/** 图上用短名（完整标题不上图）；名字按身份取，不按标题文本猜。 */
export function shortEventLabel(
  event: Readonly<{ label: string; eventNameKey?: string; measureKeys?: readonly string[]; seriesId?: string }>,
  text: MacroIndicatorDrawerText
): string {
  if (event.seriesId === 'usa-policy-rate-decision') return text.eventNames.decision
  if (event.seriesId === 'usa-monetary-policy-minutes') return text.eventNames.minutes
  const matched = matchedRelevantConcept({ at: '', label: event.label, ...(event.measureKeys ? { measureKeys: event.measureKeys } : {}) })
  return nameOfMetricKey(matched ?? event.eventNameKey, text) ?? event.label
}

/** 事件短名按**概念**取（季调/未季调是同一个概念的两个变体），加变体不用改这里。 */
const eventNameKeyByConcept: Readonly<Record<string, 'cpi' | 'coreCpi' | 'payrolls' | 'corePce'>> = Object.freeze({
  'US.CPI.YOY': 'cpi',
  'US.CORE_CPI.YOY': 'coreCpi',
  'US.NONFARM.CHANGE': 'payrolls',
  'US.CORE_PCE.YOY': 'corePce'
})

function nameOfMetricKey(metricKey: string | undefined, text: MacroIndicatorDrawerText): string | undefined {
  if (metricKey === undefined) return undefined
  const concept = eventNameKeyByConcept[metricKey] ?? eventNameKeyByConcept[metricConcept(metricKey)]
  return concept === undefined ? undefined : text.eventNames[concept]
}

/** 概念归一：读契约那张唯一表，不在本地再写一份口径映射（未知码原样返回）。 */
function metricConcept(metricKey: string): string {
  return metricConceptOf(metricKey)
}
