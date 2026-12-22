import { useEffect, useMemo, useState, type RefObject } from 'react'

import { useShellLanguage } from '@platform/ui/shell/ShellLanguageContext'
import { useShellTimeZone } from '@platform/ui/shell/ShellTimeZoneContext'
import { formatShellCompactInstant, formatShellInstant, formatShellTimeZoneLabel } from '@platform/ui/time/shellTimeFormat'

import { shortClock } from '../cockpitExtrasFormat'

/**
 * 图表测量与时刻格式。设计稿里的每张图都按宿主实测尺寸画（`svg(host, hw, hh)`），
 * 尺寸从 `.chart` 容器来，不读 window。
 */
export function useHostBox(
  ref: RefObject<HTMLElement | null>,
  fallback: Readonly<{ w: number; h: number }>,
  landscapeOnly = false
): Readonly<{ w: number; h: number }> {
  const { w: fallbackW, h: fallbackH } = fallback
  const [box, setBox] = useState<Readonly<{ w: number; h: number }>>({ w: fallbackW, h: fallbackH })
  useEffect(() => {
    const node = ref.current
    if (node === null) return undefined
    const measure = (): void => {
      const w = Math.round(node.clientWidth)
      const h = Math.round(node.clientHeight)
      if (w > 40 && h > 40 && (!landscapeOnly || w / h > 3)) {
        setBox((current) => current.w === w && current.h === h ? current : { w, h })
      } else {
        setBox((current) => current.w === fallbackW && current.h === fallbackH ? current : { w: fallbackW, h: fallbackH })
      }
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return undefined
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [ref, fallbackW, fallbackH, landscapeOnly])
  return box
}

export function useDetailTimeFormats(): Readonly<{
  full: (instant: string) => string
  short: (instant: string) => string
  zoneLabel: string
}> {
  const timeZone = useShellTimeZone()
  const locale = useShellLanguage()
  return useMemo(() => ({
    full: (instant: string) => formatShellInstant(instant, { timeZone, locale, precision: 'minute' }),
    short: (instant: string) => shortClock(formatShellCompactInstant(instant, { timeZone, locale })),
    zoneLabel: formatShellTimeZoneLabel(timeZone)
  }), [timeZone, locale])
}
