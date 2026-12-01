import { IconButton } from '@platform/ui/components/icon-button'
import { Popover } from '@platform/ui/components/popover'
import { Info } from 'lucide-react'

import type { MacroIndicatorCardFact } from '../../../service/intelligence/macro-calendar/macroIndicatorCardFacts'
import type { EconomicCalendarText } from '../../features/macro/economic-calendar/economicCalendarText'
import { calendarDisplayDate, calendarDisplayTime } from '../../features/macro/economic-calendar/economicCalendarDayModel'
import {
  formatIndicatorCardDeviation, formatIndicatorCardValue, macroIndicatorDeviation
} from '../../../contracts/macro/macroIndicatorCardDisplay'
import type { MacroIndicatorDrawerText } from './macroIndicatorDrawerText'
import { releaseCountdownFor } from './releaseCountdown'
import type { IndicatorRow } from './IndicatorCards'

/**
 * 卡片上的**文字与取值**：预期差那一格、时间标签、底部来源行、卡头那颗 ⓘ。
 *
 * 从 `IndicatorCards.tsx` 抽出来的（2026-11-27，那个文件撞上 500 行）：这里全是纯函数与一个
 * 只读小组件，没有翻页、没有默认页那类状态。判据仍只有一处——预期差的方向与容差读契约层
 * `macroIndicatorDeviation`，数字格式读 `formatIndicatorCardValue` / `formatIndicatorCardDeviation`。
 */

const MINUTE_MS = 60 * 1000
const HOUR_MS = 60 * MINUTE_MS
const DAY_MS = 24 * HOUR_MS

export function stateLine(input: Readonly<{
  rows: readonly Readonly<{ fact: MacroIndicatorCardFact | undefined }>[]
  text: MacroIndicatorDrawerText
  timeZone: string
  market: boolean
  volume: number | undefined
  observedAt: string | undefined
}>): string {
  const { rows, text, timeZone, market, volume, observedAt } = input
  if (volume !== undefined) {
    return `${text.cardFace.volume.replace('{value}', `$${Math.round(volume).toLocaleString('en-US')}`)} · ${text.cardFace.observed.replace('{time}', `${calendarDisplayTime(observedAt ?? '', timeZone)} ${text.cardFace.beforeRelease}`)}`
  }
  if (observedAt !== undefined) {
    return `${text.cardFace.expectedState.replace('{state}', market ? text.cardFace.stateMarket : text.cardFace.stateProvider)} · ${text.cardFace.observed.replace('{time}', calendarDisplayTime(observedAt, timeZone))}`
  }
  const noSchedule = rows.every((entry) => entry.fact?.next === undefined)
  return text.cardFace.expectedState.replace('{state}', noSchedule ? text.cardFace.stateNoSchedule : text.cardFace.expectedMissing)
}

/** 预期差那一格：方向只有三种，`0.0pp` 是「正好」不是「没有」。 */
export function chipText(
  fact: MacroIndicatorCardFact | undefined,
  row: IndicatorRow,
  text: MacroIndicatorDrawerText
): Readonly<{ label: string; tone: 'up' | 'down' | 'flat' }> | undefined {
  const value = fact?.value
  const expected = fact?.consensus?.value
  if (value === undefined || expected === undefined) return undefined
  // 方向与容差只有一处（契约层）：偏离预期的通知事实读同一个判据，不许两边各算一遍。
  const deviation = macroIndicatorDeviation(value, expected, row.kind)
  const diff = deviation.direction === 'inline' ? 0 : value - expected
  const flat = deviation.direction === 'inline'
  const label = `${formatDiff(diff, row.kind)} · ${flat ? text.cardFace.chipFlat : deviation.direction === 'above' ? text.cardFace.chipUp : text.cardFace.chipDown}`
  return { label, tone: flat ? 'flat' : deviation.direction === 'above' ? 'up' : 'down' }
}

/** 已发布页的时间标签：**无条件渲染**，文案按阶梯往下来（分钟 → 小时 → 昨天/前天 → N 天前）。 */
export function publishedTag(fact: MacroIndicatorCardFact | undefined, text: MacroIndicatorDrawerText, now: string): string | undefined {
  const releasedAt = fact?.releasedAt
  if (releasedAt === undefined) return undefined
  const elapsed = Date.parse(now) - Date.parse(releasedAt)
  if (!Number.isFinite(elapsed) || elapsed < 0) return undefined
  // 取整方向与倒计时相反：已过的时间向下取整，<1 分钟统一写 1 分钟（不出现「0 分钟」）。
  if (elapsed < HOUR_MS) return text.published.minutes.replace('{minutes}', String(Math.max(1, Math.floor(elapsed / MINUTE_MS))))
  if (elapsed < DAY_MS) return text.published.hours.replace('{hours}', String(Math.floor(elapsed / HOUR_MS)))
  const days = Math.floor(elapsed / DAY_MS)
  if (days === 1) return text.published.yesterday
  if (days === 2) return text.published.beforeYesterday
  return text.published.daysAgo.replace('{days}', String(days))
}

/**
 * 只有官方序列的**观测日**时：写「更新于 MM-DD」，**不许写「发布」**。
 *
 * 这正是这条标签存在的理由：混用会让读者以为那天有一场发布，而日历上根本没有——
 * 发布日回答「事情什么时候发生」，观测日只回答「我们什么时候看到这个数」。
 * 两者都有时发布日优先（`publishedTag` 先返回，这里不参与）。
 */
export function updatedTag(
  fact: MacroIndicatorCardFact | undefined,
  text: MacroIndicatorDrawerText,
  timeZone: string
): string | undefined {
  if (fact?.releasedAt !== undefined) return undefined
  const observedAt = fact?.seriesObservedAt
  if (observedAt === undefined) return undefined
  const date = calendarDisplayDate(observedAt, timeZone)
  return date.length === 0 ? undefined : text.cardFace.updatedAt.replace('{date}', date.slice(5))
}

/** 距发布那个 tag：形态由 `releaseCountdownFor` 定，文案按键装配。 */
export function countdownTag(
  next: NonNullable<MacroIndicatorCardFact['next']>,
  text: MacroIndicatorDrawerText,
  now: string,
  timeZone: string
): Readonly<{ label: string; tier: 'far' | 'near' | 'imminent' }> | undefined {
  const countdown = releaseCountdownFor({
    now,
    nowDate: calendarDisplayDate(now, timeZone),
    releaseAt: next.releaseAt,
    releaseDate: calendarDisplayDate(next.releaseAt, timeZone),
    ...(next.timePrecision === undefined ? {} : { timePrecision: next.timePrecision })
  })
  if (countdown.kind === 'past') return undefined
  if (countdown.kind === 'days') {
    // 7 天以外也是强调色（只是不加粗）：它提醒「还有多少天」，不该看起来像次要信息。
    return countdown.days === 0
      ? { label: text.countdown.today, tier: 'imminent' }
      : { label: text.countdown.days.replace('{days}', String(countdown.days)), tier: countdown.days <= 7 ? 'near' : 'far' }
  }
  if (countdown.kind === 'countdown') {
    return { label: text.countdown.hoursMinutes.replace('{hours}', String(countdown.hours)).replace('{minutes}', String(countdown.minutes)), tier: 'imminent' }
  }
  return { label: text.countdown.minutes.replace('{minutes}', String(countdown.minutes)), tier: 'imminent' }
}

/**
 * 值：人数类带号（+165K），年率与失业率不带正号，月率与时薪带正负号。
 *
 * 实现在契约层（`formatIndicatorCardValue`）：服务侧「借备源预期」的比对必须与这里同一个
 * 四舍五入，否则 .x5 边界上两边会分叉（用户 2026-11 拍板）。
 */
export const formatValue = formatIndicatorCardValue

/** 预期差：实现只有一处（`formatIndicatorCardDeviation`）——通知里那句「偏离多少」读同一处。 */
const formatDiff = formatIndicatorCardDeviation

export function stamp(instant: string, timeZone: string): string {
  return `${calendarDisplayDate(instant, timeZone).slice(5)} ${calendarDisplayTime(instant, timeZone)}`
}

export function sourceLine(
  fact: MacroIndicatorCardFact | undefined,
  text: MacroIndicatorDrawerText,
  calendarText: EconomicCalendarText,
  timeZone: string
): string {
  const source = sourceLabelOf(fact, calendarText, text)
  if (fact?.releasedAt === undefined) return source
  return text.cardFace.sourceLine.replace('{source}', source).replace('{time}', stamp(fact.releasedAt, timeZone))
}

export function sourceLabelOf(fact: MacroIndicatorCardFact | undefined, calendarText: EconomicCalendarText, text: MacroIndicatorDrawerText): string {
  if (fact?.source === 'fred') return text.sourceFred
  if (fact?.source === 'narwhal') return calendarText.market.source
  return ''
}

/** 卡头的 ⓘ：解释「为什么没有这个数」。卡面正文不放解释性句子。 */
export function CardWhy({ resolveKey }: Readonly<{ resolveKey: (key: string) => string }>): React.ReactElement {
  return <Popover
    labelKey="mk.cardWhy"
    resolveText={resolveKey}
    trigger={(triggerProps) => <IconButton {...triggerProps} ariaLabelKey="mk.cardWhyAria"
      icon={Info} size="sm" variant="plain" resolveText={resolveKey} />} />
}
