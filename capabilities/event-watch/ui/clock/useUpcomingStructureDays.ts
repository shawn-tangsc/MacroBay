import { useEffect, useRef, useState } from 'react'

import type { MarketCalendarMonthRead } from '../calendar/readMarketCalendarMonth'
import { localizedPairFor } from '@capabilities/event-watch/browser'
import { marketStructureEventKey } from '../../macro-calendar/marketStructureSchedule'
import { clockDayGap } from './clockPlaqueLayout'
import { clockArrowGeometry } from './clockRingArrows'

/**
 * 近 30 天的「仓位变化期」（用户 2026-11 定，界面设计给规格）：四巫日、指数季度调整与年度重排、
 * 年度重构、中季调整——**这些日期不进月格名字位、不进时报数，也不上时钟环的名字带**，
 * 只在环内 r65 打小方点、文字进卡右下 ⓘ 的一节。
 *
 * 取数走**页面已有的那个月读口**（`readCalendarMonth`），不新建客户端、不新开 IPC：
 * 只读「今天 → 今天+30 天」跨到的那两三个月。读不到按「没有」处理——这些小标是补充信息，
 * 不许因为它读不到就让整张卡报错。
 *
 * 事件码只认写入侧那一份映射（`marketStructureEventKey`）：五条规则各一个码，
 * 月度期权到期**不在其中**（它有自己那一组，环上另说）。
 */
const STRUCTURE_RULE_IDS = [
  'market.quad-witching',
  'market.index-rebalance-quarterly',
  'market.index-rebalance-annual',
  'market.index-reconstitution-annual',
  'market.index-rebalance-mid-quarter'
] as const

/** 环上小方点与 ⓘ 清单共用这一份：哪五个事件码算「仓位变化期」。 */
export const marketStructureEventCodes: ReadonlySet<string> = new Set(STRUCTURE_RULE_IDS.map((id) => marketStructureEventKey(id)))

export type UpcomingStructureDay = Readonly<{
  /** 事件码（同一天几条时按优先级挑名字用）。 */
  code: string
  /** UTC 日历日 `YYYY-MM-DD`（与写库那一侧同一个日键）。 */
  day: string
  /** 显示名：名表里那一对（中文简称 / 英文全名）；名表没有就退回行标题。 */
  name: string
  /** 距今天数（0 = 今天）。 */
  daysUntil: number
}>

/**
 * 环上的窗口（用户 2026-12-01 最终版）：**出现前 30 天到出现后 3 天**，两端都含。
 *
 * 未来 30 天与月格左缘/名字位一致；过去只留 3 天——那是让「刚过去的四巫日」还挂在环上，
 * 而不是当天就从环上消失。
 */
export const STRUCTURE_HORIZON_DAYS = clockArrowGeometry.structureDaysAhead
export const STRUCTURE_PAST_DAYS = clockArrowGeometry.structureDaysBehind

export function upcomingStructureDays(input: Readonly<{
  today: string
  locale: 'zh-CN' | 'en-US'
  horizonDays?: number
  events: readonly Readonly<{ scheduledAt?: string; eventNameKey?: string; title?: string }>[]
}>): readonly UpcomingStructureDay[] {
  const out: UpcomingStructureDay[] = []
  const seen = new Set<string>()
  for (const event of input.events) {
    const code = event.eventNameKey
    if (code === undefined || !marketStructureEventCodes.has(code)) continue
    if (event.scheduledAt === undefined) continue
    const day = event.scheduledAt.slice(0, 10)
    const daysUntil = clockDayGap(input.today, day)
    const horizon = input.horizonDays ?? STRUCTURE_HORIZON_DAYS
    if (!Number.isFinite(daysUntil) || daysUntil < -STRUCTURE_PAST_DAYS || daysUntil > horizon) continue
    const key = `${code}:${day}`
    if (seen.has(key)) continue
    seen.add(key)
    const pair = localizedPairFor(code)
    const name = pair === undefined ? (event.title ?? '') : (input.locale === 'zh-CN' ? pair.zh : pair.en)
    if (name === '') continue
    out.push(Object.freeze({ code, day, name, daysUntil }))
  }
  // 同一天多条时按事件码排一次，顺序稳定（同一天的季度调整与四巫日并列出现，不合并）。
  return Object.freeze(out.sort((left, right) => left.daysUntil - right.daysUntil || left.name.localeCompare(right.name)))
}

/**
 * **日历源给的「市场预期」**（用户 2026-12-04）：标准行既有盘口那一档，也有数据商/官方行自带的共识。
 * 卡片中心的「预期」两个都要认：盘口 → 日历源共识，两个都有就都显示，都没有才是「暂无预期」。
 *
 * 与结构日**同一次月读**（同一个 `asOf`）：只取「还没到的那些发布」里**每个概念最近的一条**共识，
 * 已经发布的共识属于「本期共识」，那一条由卡片读数（facts）给，不在这里重复。
 */
export type SurveyExpectation = Readonly<{ value: string; at: string }>

export function surveyExpectationsFrom(input: Readonly<{
  metricConceptOf: (metricKey: string) => string
  nowIso: string
  events: readonly Readonly<{ scheduledAt?: string; eventNameKey?: string; measureKeys?: readonly string[]; consensus?: Readonly<{ displayValue: string }> | null }>[]
}>): Readonly<Record<string, SurveyExpectation>> {
  const now = Date.parse(input.nowIso)
  if (!Number.isFinite(now)) return {}
  const out: Record<string, SurveyExpectation> = {}
  for (const event of input.events) {
    const value = event.consensus?.displayValue
    if (value === undefined || value === '') continue
    const at = event.scheduledAt
    if (at === undefined || !(Date.parse(at) >= now)) continue
    const keys = event.measureKeys ?? (event.eventNameKey === undefined ? [] : [event.eventNameKey])
    for (const key of keys) {
      const concept = input.metricConceptOf(key)
      const seen = out[concept]
      // 同一概念多条：留**最近那一条**（下一次发布），别拿更远那一期顶上去。
      if (seen !== undefined && Date.parse(seen.at) <= Date.parse(at)) continue
      out[concept] = Object.freeze({ value, at })
    }
  }
  return Object.freeze(out)
}

/**
 * 读「今天起 30 天」那几个月的日历，挑出结构日。
 *
 * 与 `useCurveReleaseEvents` 同一套纪律：同一个 `asOf` + 窗口只读一次；读失败当没有。
 * 读的月份由窗口端点算，不写死「本月 + 下月」——30 天窗口可能跨到第三个月（1 月底 + 30 天）。
 */
export type ClockCalendarWindow = Readonly<{
  days: readonly UpcomingStructureDay[]
  /** 概念 → 日历源共识（下一次发布）；没有共识的概念不出现。 */
  survey: Readonly<Record<string, SurveyExpectation>>
}>

/**
 * 一次月读给两样东西：近 30 天的结构日 + 下一次发布的日历源共识。
 *
 * 同一个盘口月读、同一个 `asOf`、同一批事件——分两次读会出现「结构日按这个快照、共识按另一个」。
 */
export function useClockCalendarWindow(input: Readonly<{
  metricConceptOf: (metricKey: string) => string
  enabled: boolean
  readCalendarMonth?: (month: string, asOf: string) => Promise<MarketCalendarMonthRead | null>
  asOf?: string
  nowIso?: string
  today: string
  locale: 'zh-CN' | 'en-US'
}>): ClockCalendarWindow {
  const [window, setWindow] = useState<ClockCalendarWindow>({ days: [], survey: {} })
  const reader = useRef(input.readCalendarMonth)
  reader.current = input.readCalendarMonth
  const conceptOf = useRef(input.metricConceptOf)
  conceptOf.current = input.metricConceptOf
  const { enabled, asOf, today, locale, nowIso } = input
  /**
   * 「现在」只从 ref 里取最新值，**不进依赖**（Chief 2026-12-10 查实的那场 12 次/秒）：
   * 宿主（`DashboardMacroRow`）每次渲染现算 `nowIso`，而它一变这个 effect 就重跑——
   * 一次跑读**今天到 +30 天跨的两个月**，于是每一帧都打两条月读 IPC，日志里就是
   * 2026-12 / 2027-01 交替、8 分钟 6117 条。跨月读只需分钟粒度：依赖降成「哪一分钟」。
   */
  const readAsOf = useRef(asOf)
  readAsOf.current = asOf
  const readNowIso = useRef(nowIso)
  readNowIso.current = nowIso
  const asOfMinute = typeof asOf === 'string' ? asOf.slice(0, 16) : undefined
  const nowIsoMinute = typeof nowIso === 'string' ? nowIso.slice(0, 16) : undefined
  /** 上一次落到状态里的内容签名：同一分钟重算出来的同一份结果不再重设状态（省掉一轮子组件重渲染）。 */
  const signature = useRef('')
  useEffect(() => {
    const read = reader.current
    const asOf = readAsOf.current
    if (!enabled || read === undefined || asOf === undefined || today.length < 10) {
      setWindow((previous) => (previous.days.length === 0 && Object.keys(previous.survey).length === 0
        ? previous : { days: [], survey: {} }))
      signature.current = ''
      return undefined
    }
    let current = true
    void Promise.all(monthsCovering(today, STRUCTURE_HORIZON_DAYS, STRUCTURE_PAST_DAYS)
      .map((month) => read(month, asOf).catch(() => null)))
      .then((pages) => {
        if (!current) return
        const events = pages.flatMap((page) => page?.events ?? [])
        const next: ClockCalendarWindow = {
          days: upcomingStructureDays({ today, locale, events: events as never }),
          survey: surveyExpectationsFrom({
            metricConceptOf: conceptOf.current,
            nowIso: readNowIso.current ?? `${today}T00:00:00.000Z`,
            events: events as never
          })
        }
        const key = `${next.days.length}|${Object.keys(next.survey).length}|${today}`
        if (key === signature.current) return
        signature.current = key
        setWindow(next)
      })
      .catch(() => { if (current) { signature.current = ''; setWindow({ days: [], survey: {} }) } })
    return () => { current = false }
  }, [enabled, asOfMinute, today, locale, nowIsoMinute])
  return window
}

/**
 * 覆盖 `[today − pastDays, today + horizonDays]` 的月份（升序、去重）。
 *
 * 过去那几天也要读：刚过去的四巫日仍在窗口里，跨月时（如 1 号看上月最后一天）不读上月就永远看不到它。
 */
export function monthsCovering(today: string, horizonDays: number, pastDays = 0): readonly string[] {
  const startOfToday = Date.parse(`${today.slice(0, 10)}T00:00:00.000Z`)
  if (!Number.isFinite(startOfToday)) return []
  const start = startOfToday - pastDays * 86_400_000
  const end = startOfToday + horizonDays * 86_400_000
  const months: string[] = []
  const cursor = new Date(start)
  cursor.setUTCDate(1)
  while (cursor.getTime() <= end) {
    months.push(cursor.toISOString().slice(0, 7))
    cursor.setUTCMonth(cursor.getUTCMonth() + 1)
    if (months.length > 6) break
  }
  return months
}
