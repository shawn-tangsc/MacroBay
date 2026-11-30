import { useEffect, useRef, useState } from 'react'

import type { MarketCalendarMonthRead } from './readMarketCalendarMonth'
import { localizedPairFor } from '../../../service/intelligence/macro-calendar/marketCalendarCodeNames'
import { marketStructureEventKey } from '../../../service/intelligence/macro-calendar/marketStructureWrite'
import { clockDayGap } from './clockPlaqueLayout'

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
  /** UTC 日历日 `YYYY-MM-DD`（与写库那一侧同一个日键）。 */
  day: string
  /** 显示名：名表里那一对（中文简称 / 英文全名）；名表没有就退回行标题。 */
  name: string
  /** 距今天数（0 = 今天）。 */
  daysUntil: number
}>

/** 30 天窗：**含当天，含第 30 天**；第 31 天起不出现（界面设计判据②）。 */
export const STRUCTURE_HORIZON_DAYS = 30

export function upcomingStructureDays(input: Readonly<{
  today: string
  locale: 'zh-CN' | 'en-US'
  horizonDays?: number
  events: readonly Readonly<{ scheduledAt?: string; eventNameKey?: string; title?: string }>[]
}>): readonly UpcomingStructureDay[] {
  const horizon = input.horizonDays ?? STRUCTURE_HORIZON_DAYS
  const out: UpcomingStructureDay[] = []
  const seen = new Set<string>()
  for (const event of input.events) {
    const code = event.eventNameKey
    if (code === undefined || !marketStructureEventCodes.has(code)) continue
    if (event.scheduledAt === undefined) continue
    const day = event.scheduledAt.slice(0, 10)
    const daysUntil = clockDayGap(input.today, day)
    if (!Number.isFinite(daysUntil) || daysUntil < 0 || daysUntil > horizon) continue
    const key = `${code}:${day}`
    if (seen.has(key)) continue
    seen.add(key)
    const pair = localizedPairFor(code)
    const name = pair === undefined ? (event.title ?? '') : (input.locale === 'zh-CN' ? pair.zh : pair.en)
    if (name === '') continue
    out.push(Object.freeze({ day, name, daysUntil }))
  }
  // 同一天多条时按事件码排一次，顺序稳定（同一天的季度调整与四巫日并列出现，不合并）。
  return Object.freeze(out.sort((left, right) => left.daysUntil - right.daysUntil || left.name.localeCompare(right.name)))
}

/**
 * 读「今天起 30 天」那几个月的日历，挑出结构日。
 *
 * 与 `useCurveReleaseEvents` 同一套纪律：同一个 `asOf` + 窗口只读一次；读失败当没有。
 * 读的月份由窗口端点算，不写死「本月 + 下月」——30 天窗口可能跨到第三个月（1 月底 + 30 天）。
 */
export function useUpcomingStructureDays(input: Readonly<{
  enabled: boolean
  readCalendarMonth?: (month: string, asOf: string) => Promise<MarketCalendarMonthRead | null>
  asOf?: string
  today: string
  locale: 'zh-CN' | 'en-US'
}>): readonly UpcomingStructureDay[] {
  const [days, setDays] = useState<readonly UpcomingStructureDay[]>([])
  const reader = useRef(input.readCalendarMonth)
  reader.current = input.readCalendarMonth
  const { enabled, asOf, today, locale } = input
  useEffect(() => {
    const read = reader.current
    if (!enabled || read === undefined || asOf === undefined || today.length < 10) {
      setDays((previous) => (previous.length === 0 ? previous : []))
      return undefined
    }
    let current = true
    void Promise.all(monthsCovering(today, STRUCTURE_HORIZON_DAYS).map((month) => read(month, asOf).catch(() => null)))
      .then((pages) => {
        if (!current) return
        const events = pages.flatMap((page) => page?.events ?? [])
        setDays(upcomingStructureDays({ today, locale, events: events as never }))
      })
      .catch(() => { if (current) setDays([]) })
    return () => { current = false }
  }, [enabled, asOf, today, locale])
  return days
}

/** 覆盖 `[today, today+horizon]` 的月份（升序、去重）。 */
export function monthsCovering(today: string, horizonDays: number): readonly string[] {
  const start = Date.parse(`${today.slice(0, 10)}T00:00:00.000Z`)
  if (!Number.isFinite(start)) return []
  const end = start + horizonDays * 86_400_000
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
