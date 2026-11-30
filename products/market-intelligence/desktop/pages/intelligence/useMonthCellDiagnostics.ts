import { useEffect, useRef } from 'react'

import type { MarketCalendarEvent } from '../../../contracts/macro/marketCalendarQueryContracts'

type Cell = Readonly<{ dateKey: string; items: readonly Readonly<{ metricKey: string; name: string }>[] }>

/**
 * **开发环境一次性诊断**（Chief 2026-11-30）：月格到底收到什么，只打结构、不打值内容。
 *
 * 为什么单独成文件：`MiniReleaseCalendar.tsx` 已经贴着 500 行上限，把一次性诊断塞进去会顶穿门禁；
 * 而且它是临时设施，定位完就删——放在独立文件里删起来也干净。
 *
 * 只在非打包环境（本机 dev 地址）打，且同一个月只打一次，避免每次重绘都刷屏。
 */
export function useMonthCellDiagnostics(month: string, readMonth: string | undefined, eventCount: number, weeks: readonly (readonly Cell[])[]): void {
  const loggedKey = useRef<string | undefined>(undefined)
  useEffect(() => {
    const host = typeof window === 'undefined' ? '' : window.location.hostname
    if (host !== 'localhost' && host !== '127.0.0.1') return
    // 只在「手上这份数据确实属于这个月」时打：换月那一帧还握着上个月那份。
    if (readMonth !== month) return
    const key = `${month}|${eventCount}`
    if (loggedKey.current === key) return
    loggedKey.current = key
    const cells = weeks.flat()
    const describe = (day: string): readonly string[] => (cells.find((cell) => cell.dateKey === day)?.items ?? [])
      .map((item) => `${item.metricKey || '(no-code)'} · ${item.name}`)
    // 只打结构：条目数、码、名字。**不打任何值内容**。
    /**
     * 用 `console.warn` 而不是 `console.info`：主进程只把渲染层的 **warning / error** 写进应用日志
     * （`platform/desktop/window/rendererProcessDiagnostics.ts` 的 console-message 分支会丢掉 info）。
     * 走这条既有通道即可落到与应用其余日志同一个文件、同一套写法，不必为一条诊断新开 IPC。
     */
    console.warn('[calendar-month]', JSON.stringify({ month, events: eventCount, '12-09': describe('2026-12-09'), '12-18': describe('2026-12-18') }))
  }, [month, readMonth, eventCount, weeks])
}

export type { MarketCalendarEvent }
