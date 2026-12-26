/**
 * 首页日期标题的 DSH 全天总用量：按读者时区的日期列表读整天全部会话的值。
 *
 * - 与任务卡的 payload.tokens 完全不同源，不参与任务合计；
 * - 首载/日期或时区变化/首页重拉/实时事件/页签重新激活时刷新；不轮询、不新增定时器；
 * - 刷新期间保留旧值，失败才切 unavailable；每次请求带代数，旧响应丢弃；飞行中再触发记一次补跑。
 * - 瞬时失败（查询超时/库忙）只自动重试一次（约 1s 后）；其它原因直接 unavailable；新触发/换键/卸载取消旧重试。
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

/** 瞬时失败后的一次有界重试间隔（不持续轮询）。 */
export const HOME_DSH_USAGE_RETRY_DELAY_MS = 1000
const TRANSIENT_RETRY_REASONS: ReadonlySet<string> = new Set(['usage-query-timeout', 'usage-db-busy'])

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
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const mountedRef = useRef(true)
  const activeRef = useRef(active)

  const cancelRetry = useCallback((): void => {
    if (retryTimerRef.current === undefined) return
    clearTimeout(retryTimerRef.current)
    retryTimerRef.current = undefined
  }, [])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      generationRef.current += 1
      cancelRetry()
    }
  }, [cancelRetry])

  const commit = useCallback((next: HomeDshUsageView): void => {
    viewRef.current = next
    if (mountedRef.current) setView(next)
  }, [])

  const run = useCallback(async (allowRetry: boolean): Promise<void> => {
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
        if (allowRetry && TRANSIENT_RETRY_REASONS.has(response.reasonCode)) {
          // 第一次瞬时失败先不切 unavailable：等约 1s 的这一次重试；重试再失败才落 unavailable。
          cancelRetry()
          retryTimerRef.current = setTimeout(() => {
            retryTimerRef.current = undefined
            if (!mountedRef.current) return
            generationRef.current += 1
            void run(false)
          }, HOME_DSH_USAGE_RETRY_DELAY_MS)
          return
        }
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
        void run(true)
      }
    }
  }, [commit, cancelRetry])

  const trigger = useCallback((): void => {
    cancelRetry()
    generationRef.current += 1
    void run(true)
  }, [run, cancelRetry])

  useEffect(() => {
    const key = `${timeZone}|${daysKey}`
    if (lastKeyRef.current !== key) {
      lastKeyRef.current = key
      // 请求键变化（日期集合或时区）：旧日期的值不能冒充新键的结果，先回到 loading（省略 DSH 段）。
      commit({ status: 'loading' })
      if (daysKey === '') {
        cancelRetry()
        generationRef.current += 1
        return
      }
    }
    trigger()
  }, [trigger, daysKey, timeZone, refreshKey, commit, cancelRetry])

  useEffect(() => {
    const wasActive = activeRef.current
    activeRef.current = active
    if (active && !wasActive) trigger()
  }, [active, trigger])

  return view
}
