/**
 * 申猴 · 情报黑市 — 读者时区的时刻展示（只消费平台时间层）。
 *
 * 显示时区来自窗口级 `ShellTimeZoneProvider`，不写死 HKT / 东八区、不手拼 `publishedHk`。
 * 快照里的时刻字段只读 UTC ISO；所有可见串都由这里按读者时区现算。
 */
import { useMemo } from 'react'

import { useShellLanguage } from '@platform/ui/shell/ShellLanguageContext'
import { useShellTimeZone } from '@platform/ui/shell/ShellTimeZoneContext'
import {
  formatShellDay,
  formatShellTimeOfDay,
  formatShellTimeZoneLabel
} from '@platform/ui/time/shellTimeFormat'

import { bazaarKey, type BazaarResolveText } from './bazaarModel'
import type { BazaarTextLanguage } from '../../i18n/bazaarText'

export type BazaarTime = Readonly<{
  timeZone: string
  language: BazaarTextLanguage
  locale: string
  /** `YYYY-MM-DD HH:mm`。 */
  fullMinute: (iso: string) => string
  /** `MM-DD HH:mm`。 */
  dateTime: (iso: string) => string
  /** `.news-item .when` 第一行：`MM-DD`。 */
  listDay: (iso: string) => string
  /** `.news-item .when` 第二行：`HH:mm`。 */
  listTime: (iso: string) => string
  /** 按读者时区的日键 `YYYY-MM-DD`。 */
  dayKey: (iso: string) => string
  /** 日分组标题（填月份、日期数字，文案来自文案表）。 */
  dayLabel: (iso: string, resolveText: BazaarResolveText) => string
  /** 顶栏时钟：`HH:mm:ss GMT+8`（格式与壳层一致）。 */
  clock: (now: Date) => string
}>

function partsOf(iso: string, timeZone: string): Readonly<{
  year: string
  month: string
  day: string
  hour: string
  minute: string
  second: string
}> | null {
  const parsed = Date.parse(iso)
  if (!Number.isFinite(parsed)) return null
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
      hourCycle: 'h23'
    }).formatToParts(new Date(parsed))
    const read = (type: Intl.DateTimeFormatPartTypes): string =>
      parts.find((part) => part.type === type)?.value ?? ''
    const year = read('year')
    const month = read('month')
    const day = read('day')
    const hour = read('hour')
    const minute = read('minute')
    const second = read('second')
    if (year === '' || month === '' || day === '' || hour === '' || minute === '') return null
    return { year, month, day, hour, minute, second }
  } catch {
    return null
  }
}

export function makeBazaarTime(timeZone: string, language: BazaarTextLanguage): BazaarTime {
  const locale = language
  const fullMinute = (iso: string): string => {
    const parts = partsOf(iso, timeZone)
    return parts === null ? '' : `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}`
  }
  const dateTime = (iso: string): string => {
    const parts = partsOf(iso, timeZone)
    return parts === null ? '' : `${parts.month}-${parts.day} ${parts.hour}:${parts.minute}`
  }
  const listDay = (iso: string): string => {
    const parts = partsOf(iso, timeZone)
    return parts === null ? '' : `${parts.month}-${parts.day}`
  }
  const listTime = (iso: string): string => {
    const parts = partsOf(iso, timeZone)
    return parts === null ? '' : `${parts.hour}:${parts.minute}`
  }
  const dayKey = (iso: string): string => formatShellDay(iso, timeZone) ?? ''
  const dayLabel = (iso: string, resolveText: BazaarResolveText): string => {
    const parts = partsOf(iso, timeZone)
    if (parts === null) return ''
    return resolveText(bazaarKey('time.daySep'), {
      month: parts.month,
      day: parts.day
    })
  }
  const clock = (now: Date): string => {
    const iso = now.toISOString()
    const time = formatShellTimeOfDay(iso, { timeZone, precision: 'second' }) ?? ''
    const zone = formatShellTimeZoneLabel(timeZone, locale, now)
    return `${time} ${zone}`
  }
  return Object.freeze({ timeZone, language, locale, fullMinute, dateTime, listDay, listTime, dayKey, dayLabel, clock })
}

export function useBazaarTime(): BazaarTime {
  const timeZone = useShellTimeZone()
  const language = useShellLanguage()
  return useMemo(() => makeBazaarTime(timeZone, language), [timeZone, language])
}
