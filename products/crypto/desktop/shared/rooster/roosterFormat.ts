import { useMemo } from 'react'

import { useShellLanguage } from '@platform/ui/shell/ShellLanguageContext'
import { useShellTimeZone } from '@platform/ui/shell/ShellTimeZoneContext'
import {
  formatShellCompactInstant,
  formatShellInstant,
  formatShellTimeOfDay
} from '@platform/ui/time/shellTimeFormat'

/**
 * 酉鸡页的展示格式：所有瞬时按壳层时区与语言格式化，不手拼 YYYY/M/D。
 */
export type RoosterTimeFormat = Readonly<{
  /** `12 月 22 日` / `Dec 22`（显示时区）。 */
  date: (instant: string) => string
  /** `08:00`（显示时区，只有墙钟时刻）。 */
  time: (instant: string) => string
  /** `08:00:24`（显示时区，带秒；只用于有秒的真实记录）。 */
  seconds: (instant: string) => string
  /** `MM-DD HH:mm` + 时区。 */
  compact: (instant: string) => string
  /** `YYYY-MM-DD HH:mm` + 时区。 */
  full: (instant: string) => string
}>

export function useRoosterTime(): RoosterTimeFormat {
  const timeZone = useShellTimeZone()
  const locale = useShellLanguage()
  return useMemo(() => ({
    date: (instant: string) => {
      const parsed = Date.parse(instant)
      if (!Number.isFinite(parsed)) return instant
      try {
        return new Intl.DateTimeFormat(locale, { timeZone, month: 'short', day: 'numeric' }).format(new Date(parsed))
      } catch {
        return instant
      }
    },
    time: (instant: string) => formatShellTimeOfDay(instant, { timeZone }) ?? instant,
    seconds: (instant: string) => formatShellTimeOfDay(instant, { timeZone, precision: 'second' }) ?? instant,
    compact: (instant: string) => formatShellCompactInstant(instant, { timeZone, locale }),
    full: (instant: string) => formatShellInstant(instant, { timeZone, locale })
  }), [locale, timeZone])
}

export function formatRoosterNumber(value: number, locale: string, digits = 2): string {
  if (!Number.isFinite(value)) return '—'
  try {
    return new Intl.NumberFormat(locale, { maximumFractionDigits: digits, minimumFractionDigits: 0 }).format(value)
  } catch {
    return String(value)
  }
}

export function formatRoosterPrice(value: number | null | undefined, locale: string): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—'
  const digits = Math.abs(value) >= 1000 ? 0 : Math.abs(value) >= 100 ? 1 : 2
  return formatRoosterNumber(value, locale, digits)
}

export function formatRoosterSignedPercent(value: number, locale: string): string {
  if (!Number.isFinite(value)) return '—'
  const sign = value > 0 ? '+' : value < 0 ? '−' : ''
  return `${sign}${formatRoosterNumber(Math.abs(value), locale, 2)}%`
}
