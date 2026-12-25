/**
 * 首页日期标题的 DSH 全天总用量：按读者时区的日期列表读整天全部会话的值。
 *
 * - 与任务卡的 payload.tokens 完全不同源，不参与任务合计；
 * - 首载/日期或时区变化/首页重拉/实时事件/页签重新激活时刷新；不轮询、不新增定时器；
 * - 刷新期间保留旧值，失败才切 unavailable；每次请求带代数，旧响应丢弃；飞行中再触发记一次补跑。
 */
import { useCallback, useEffect, useRef, useState } from 'react'

import { resolveSystemTimeZone } from '@platform/ui/time/shellTimeFormat'
import type { DshDailyUsageDay, DshDailyUsageRequest } from '@platform/ai/agent/contracts/dshDailyUsage'

import type { HomeDshUsageView } from './homeDshUsageTypes'

export type HomeDshDailyUsageRequest = DshDailyUsageRequest

export type HomeDshDailyUsageDay = DshDailyUsageDay

export type HomeDshDailyUsageResponse =
  | Readonly<{ state: 'available'; days: readonly DshDailyUsageDay[] }>
  | Readonly<{ state: 'unavailable'; reasonCode: string }>
  | Readonly<{ state: 'rejected'; reasonCode: 'request-invalid' }>

export type HomeDshDailyUsagePorts = Readonly<{
  dshDailyUsage?: (input: HomeDshDailyUsageRequest) => Promise<HomeDshDailyUsageResponse>
}>

export function useHomeDshDailyUsage(input: Readonly<{
  ports: HomeDshDailyUsagePorts
  timeZone?: string
  days: readonly string[]
  active: boolean
  /** 首页重拉/实时事件的刷新键；值变化即补拉一次（不清旧值）。 */
  refreshKey?: string | number
}>): HomeDshUsageView {
  const { ports, days, active, refreshKey } = input
  const timeZone = input.timeZone ?? resolveSystemTimeZone()
  const daysKey = [...new Set(days.filter((day) => /^\d{4}-\d{2}-\d{2}$/u.test(day)))].sort().join(',')
  const [view, setView] = useState<HomeDshUsageView>({ status: 'loading' })
  const viewRef = useRef<HomeDshUsageView>(view)
  const latestRef = useRef({ timeZone, daysKey, ports })
  latestRef.current = { timeZone, daysKey, ports }
  const generationRef = useRef(0)
  const lastKeyRef = useRef<string | null>(null)
  const inFlightRef = useRef(false)
  const pendingRef = useRef(false)
  const mountedRef = useRef(true)
  const activeRef = useRef(active)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      generationRef.current += 1
    }
  }, [])

  const commit = useCallback((next: HomeDshUsageView): void => {
    viewRef.current = next
    if (mountedRef.current) setView(next)
  }, [])

  const run = useCallback(async (): Promise<void> => {
    if (inFlightRef.current) {
      pendingRef.current = true
      return
    }
    const generation = generationRef.current
    const { timeZone: zone, daysKey: key, ports: currentPorts } = latestRef.current
    const requestedDays = key === '' ? [] : key.split(',')
    if (requestedDays.length === 0) {
      // 空日期不发请求，也不落 ready {}（否则新日期出现时会先被当成缺键显示「读不到」）。
      return
    }
    const call = currentPorts.dshDailyUsage
    if (call === undefined) {
      commit({ status: 'unavailable', reasonCode: 'dsh-daily-usage-unavailable' })
      return
    }
    inFlightRef.current = true
    try {
      const response = await call({ timeZone: zone, days: requestedDays })
      if (!mountedRef.current || generation !== generationRef.current) {
        pendingRef.current = true
        return
      }
      if (response.state !== 'available') {
        commit({ status: 'unavailable', reasonCode: response.reasonCode })
        return
      }
      const byDay: Record<string, { totalTokens: number; calls: number }> = {}
      for (const entry of response.days) {
        if (typeof entry.day !== 'string' || typeof entry.totalTokens !== 'number' || !Number.isFinite(entry.totalTokens)) continue
        byDay[entry.day] = { totalTokens: entry.totalTokens, calls: typeof entry.calls === 'number' ? entry.calls : 0 }
      }
      commit({ status: 'ready', byDay })
    } catch {
      if (!mountedRef.current || generation !== generationRef.current) {
        pendingRef.current = true
        return
      }
      commit({ status: 'unavailable', reasonCode: 'dsh-daily-usage-failed' })
    } finally {
      inFlightRef.current = false
      if (pendingRef.current && mountedRef.current) {
        pendingRef.current = false
        void run()
      }
    }
  }, [commit])

  const trigger = useCallback((): void => {
    generationRef.current += 1
    void run()
  }, [run])

  useEffect(() => {
    const key = `${timeZone}|${daysKey}`
    if (lastKeyRef.current !== key) {
      lastKeyRef.current = key
      // 请求键变化（日期集合或时区）：旧日期的值不能冒充新键的结果，先回到 loading（省略 DSH 段）。
      commit({ status: 'loading' })
      if (daysKey === '') {
        generationRef.current += 1
        return
      }
    }
    trigger()
  }, [trigger, daysKey, timeZone, refreshKey, commit])

  useEffect(() => {
    const wasActive = activeRef.current
    activeRef.current = active
    if (active && !wasActive) trigger()
  }, [active, trigger])

  return view
}
