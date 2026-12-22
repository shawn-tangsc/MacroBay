/**
 * 巳蛇 · 新闻编辑部 — 时间展示辅助（只消费平台时间层）。
 *
 * 显示时区来自窗口级 `ShellTimeZoneProvider`，不写死东八区、不手切原始字符串。
 * 列表行、日期分组、顶栏时钟都从同一份 Intl 字段拆分派生。
 */
import {
  formatShellDay,
  formatShellTimeOfDay,
  formatShellTimeZoneLabel,
  type ShellTimePrecision
} from '@platform/ui/time/shellTimeFormat'
import { useShellLanguage } from '@platform/ui/shell/ShellLanguageContext'
import { useShellTimeZone } from '@platform/ui/shell/ShellTimeZoneContext'
import { formatShellInstant } from '@platform/ui/time/shellTimeFormat'

import { newsroomKey, type NewsroomResolveText } from './newsroomModel'

export type NewsroomTime = Readonly<{
  timeZone: string
  locale: string
  /** 完整时刻（含偏移）：详情 chip、meta 行。 */
  instant: (iso: string, precision?: ShellTimePrecision) => string
  /** 按读者时区的日键 YYYY-MM-DD。 */
  dayKey: (iso: string) => string
  /** 列表行第一行：本地日期 YYYY-MM-DD。 */
  date: (iso: string) => string
  /** 列表行第二行：本地 HH:mm。 */
  timeOfDay: (iso: string) => string
  /** 候选卡上的 MM-DD。 */
  monthDay: (iso: string) => string
  /** 日分组标题（走文案键填年/月/日数字）。 */
  dayLabel: (iso: string, resolveText: NewsroomResolveText) => string
  /** 顶栏时钟：本地 HH:MM:SS + 时区短名。 */
  clock: (now: Date) => string
}>

function partsOf(iso: string, timeZone: string): Readonly<{ year: string; month: string; day: string }> | null {
  const parsed = Date.parse(iso)
  if (!Number.isFinite(parsed)) return null
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone, year: 'numeric', month: '2-digit', day: '2-digit'
    }).formatToParts(new Date(parsed))
    const read = (type: Intl.DateTimeFormatPartTypes): string =>
      parts.find((part) => part.type === type)?.value ?? ''
    const year = read('year')
    const month = read('month')
    const day = read('day')
    return year !== '' && month !== '' && day !== '' ? { year, month, day } : null
  } catch {
    return null
  }
}

export function makeNewsroomTime(
  timeZone: string,
  locale: string,
  instantOverride?: (instant: string, precision?: ShellTimePrecision) => string
): NewsroomTime {
  const instant = (iso: string, precision: ShellTimePrecision = 'minute'): string =>
    instantOverride === undefined
      ? formatShellInstant(iso, { timeZone, locale, precision })
      : instantOverride(iso, precision)
  return {
    timeZone,
    locale,
    instant,
    dayKey: (iso: string): string => formatShellDay(iso, timeZone) ?? iso,
    date: (iso: string): string => {
      const parts = partsOf(iso, timeZone)
      return parts === null ? iso : `${parts.year}-${parts.month}-${parts.day}`
    },
    timeOfDay: (iso: string): string => formatShellTimeOfDay(iso, { timeZone, precision: 'minute' }) ?? iso,
    monthDay: (iso: string): string => {
      const parts = partsOf(iso, timeZone)
      return parts === null ? '' : `${parts.month}-${parts.day}`
    },
    dayLabel: (iso: string, resolveText: NewsroomResolveText): string => {
      const parts = partsOf(iso, timeZone)
      if (parts === null) return iso
      return resolveText(newsroomKey('published.daysep'), parts)
    },
    clock: (now: Date): string => {
      const time = formatShellTimeOfDay(now.toISOString(), { timeZone, precision: 'second' }) ?? ''
      const zone = formatShellTimeZoneLabel(timeZone, locale, now)
      return `${time} ${zone}`
    }
  }
}

export function useNewsroomTime(
  instantOverride?: (instant: string, precision?: ShellTimePrecision) => string
): NewsroomTime {
  const timeZone = useShellTimeZone()
  const locale = useShellLanguage()
  return makeNewsroomTime(timeZone, locale, instantOverride)
}
