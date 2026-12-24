import { useEffect, useRef, useState } from 'react'

import { isCanonicalFundingRateHistoryTime } from '../../contracts/fundingRateHistoryContracts'
import { projectDashboardFundingRateHistory, type DashboardFundingRateHistoryState } from '../../model/dashboardFundingRateHistoryModel'
import { trackQuietRevision } from '@platform/ui/async/quietRevision'
import { withQueryDeadline } from '@platform/ui/async/queryDeadline'

/**
 * 读失败后的有限次自动重读（2026-12-25）：主进程卡顿（13.3 秒事件循环滞后）会让这一次读撞上
 * 10 秒 `withQueryDeadline` 被判 unavailable；详情页只有「定位与费率两路都失败」才有可见重试入口，
 * 费率一路失败会永远停在「未接」。这里在后台按递增间隔最多重读 3 次，状态保持原样、不新增可见元素；
 * 真不可用（重读耗尽）仍是 unavailable，加载中/空/有数据的结果不重读。
 */
export const FUNDING_RATE_HISTORY_RETRY_DELAYS_MS: readonly number[] = Object.freeze([1_500, 4_000, 8_000])

function failureReasonOf(error: unknown): string {
  if (error !== null && typeof error === 'object') {
    const code = (error as { code?: unknown }).code
    if (typeof code === 'string' && code !== '') return code.slice(0, 120)
    if ((error as { name?: unknown }).name === 'QueryDeadlineError') return 'query-deadline'
  }
  return error instanceof Error ? error.message.slice(0, 120) : 'read-failed'
}

/**
 * `disabled` = 读者把持仓那两格关掉了：一次请求都不发，停在等待态；卡片由上层整张跳过。
 * 「没接上客户端」仍是 `unavailable`（读不到），两者不共用一个词。
 */
export function useDashboardFundingRateHistory(input: { client: { query: (input: { asOf: string }) => Promise<unknown> }; now: () => Date; disabled?: boolean; waiting?: boolean; reloadKey?: number
  /** 「采集写了库」的计数：变了就是后台重读（保留旧读数、失败沿用上一次）。 */
  revision?: number }): DashboardFundingRateHistoryState {
  const [state, setState] = useState<DashboardFundingRateHistoryState>({ state: 'loading' })
  const [mountInput] = useState(() => input)
  const revisionRef = useRef<number | undefined>(input.revision)
  useEffect(() => {
    let active = true
    let timer: ReturnType<typeof setTimeout> | undefined
    let retries = 0
    let failureLogged = false
    const quiet = trackQuietRevision(revisionRef, input.revision)
    if (input.waiting === true) { setState({ state: 'loading' }); return () => { active = false } }
    // 决定不读：终态，不再用「加载中」冒充（2026-11-11）。
    if (input.disabled === true) { setState({ state: 'unavailable' }); return () => { active = false } }
    const asOf = readClock(mountInput.now)
    if (!asOf) { setState({ state: 'unavailable' }); return () => { active = false } }
    if (typeof mountInput.client.query !== 'function') { setState({ state: 'unavailable' }); return () => { active = false } }
    const logFailure = (reason: string, willRetry: boolean): void => {
      if (failureLogged) return
      failureLogged = true
      // 一个失败回合只记一行（带原因），不随重试刷屏。
      console.warn(JSON.stringify({ marker: 'MI_FUNDING_RATE_HISTORY_READ_FAILED', reason, willRetry }))
    }
    const scheduleRetry = (reason: string): void => {
      const delay = FUNDING_RATE_HISTORY_RETRY_DELAYS_MS[retries]
      const willRetry = delay !== undefined
      logFailure(reason, willRetry)
      if (delay === undefined) return
      retries += 1
      timer = setTimeout(() => { timer = undefined; if (active) void readOnce() }, delay)
    }
    const readOnce = (): Promise<void> => withQueryDeadline(mountInput.client.query({ asOf })).then((result) => {
      if (!active) return
      const projected = projectDashboardFundingRateHistory(result, asOf)
      if (projected.state === 'unavailable') {
        // 后台重读失败沿用上一次；屏上只有「加载中」时才说读不到。
        setState(current => quiet && current.state !== 'loading' ? current : { state: 'unavailable' })
        scheduleRetry('unavailable-result')
        return
      }
      setState(projected)
    }).catch((error: unknown) => {
      // 后台重读失败沿用上一次；屏上只有「加载中」时才说读不到。
      if (!active) return
      setState(current => quiet && current.state !== 'loading' ? current : { state: 'unavailable' })
      scheduleRetry(failureReasonOf(error))
    })
    void readOnce()
    return () => { active = false; if (timer !== undefined) clearTimeout(timer) }
  }, [mountInput, input.disabled, input.waiting, input.reloadKey, input.revision])
  return state
}

function readClock(now: () => Date): string | undefined {
  try { const current = now(); const asOf = current instanceof Date && Number.isFinite(current.getTime()) ? current.toISOString() : undefined; return isCanonicalFundingRateHistoryTime(asOf) ? asOf : undefined } catch { return undefined }
}
