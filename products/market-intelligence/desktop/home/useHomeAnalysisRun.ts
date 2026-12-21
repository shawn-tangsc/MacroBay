import { useCallback, useEffect, useRef } from 'react'

import { analysisRunTargetModuleId, type AnalysisRunTargetKey } from '@platform/ai/analysis-run/contracts/analysisRunTargets'
import { marketAnalysisTimelineClient } from '../shared/analysisClients'
import { analysisTimelineRefreshPolicy } from '@platform/ai/analysis-run/ui/analysisTimelineRefreshPolicy'
import { analysisRequestStateForRefusal } from '@platform/ai/analysis-run/ui/marketAnalysisRequestRunner'
import { useAnalysisRequestState } from '@platform/ai/analysis-run/ui/useAnalysisRequestState'

/**
 * 首页页头的「立即分析」运行（§9.12.3）：**首页没有时间轴上下文**，所以这里自己发请求、
 * 自己等结果，不借用页面的 hook。
 *
 * 走的是同一个产品 IPC（`marketAnalysisTimelineClient.requestInitialAnalysis`，`mode=refresh`，
 * 选了链路就带那一档的模块 id；酉鸡不带——与看板那颗按钮的载荷逐字一致），等结果读的也是
 * 平台运行表（`getLatestAttempt`），不另立一套「跑完了没有」。
 *
 * 为什么按「基线之前那一条不算」：点之前运行表里可能已经有一条**上次**的终态运行，拿它判这一次
 * 就会变成「点完立刻说失败」。只认基线之后出现的那一条。
 */

/** 真失败：只有这两档。其余非 succeeded 终态是正常结束但没有产出，不是失败（2026-12-20）。 */
const FAILED_RUN_STATUSES = ['failed', 'invalid-output'] as const
/** 运行结束但没产出、且不是失败（stale / skipped / cancelled / superseded）。 */
const NOT_PUBLISHED_RUN_STATUSES = ['cancelled', 'stale', 'superseded', 'skipped'] as const

export type HomeAnalysisRun = Readonly<{
  requestState: ReturnType<typeof useAnalysisRequestState>[0]
  start: (target: AnalysisRunTargetKey) => Promise<void>
}>

export function useHomeAnalysisRun(): HomeAnalysisRun {
  // 与时间轴同一份请求状态机（`published` 会自己退场），首页不另造一套状态名。
  const [requestState, setRequestState] = useAnalysisRequestState(analysisTimelineRefreshPolicy.publishedNoteMs)
  const alive = useRef(true)
  const pollTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
      if (pollTimer.current !== undefined) clearTimeout(pollTimer.current)
    }
  }, [])

  const waitForThisRun = useCallback(async (baselineAttemptId: string | undefined): Promise<void> => {
    for (let polled = 0; polled < analysisTimelineRefreshPolicy.maxPollAttempts; polled += 1) {
      const latest = await marketAnalysisTimelineClient.getLatestAttempt()
      if (!alive.current) return
      const thisRun = latest !== null && latest.id !== baselineAttemptId
      if (thisRun && latest.status === 'succeeded') {
        setRequestState('published')
        return
      }
      if (thisRun && (FAILED_RUN_STATUSES as readonly string[]).includes(latest.status)) {
        setRequestState('failed')
        return
      }
      if (thisRun && (NOT_PUBLISHED_RUN_STATUSES as readonly string[]).includes(latest.status)) {
        setRequestState('not-published')
        return
      }
      await new Promise<void>((resolve) => {
        pollTimer.current = setTimeout(resolve, analysisTimelineRefreshPolicy.pollIntervalMs)
      })
      if (!alive.current) return
    }
    // 有界：等到上限就放开按钮并说清「还在跑」，不留一个永远转下去的按钮。
    setRequestState('still-running')
  }, [setRequestState])

  const start = useCallback(async (target: AnalysisRunTargetKey): Promise<void> => {
    if (!alive.current) return
    setRequestState('loading')
    const baseline = await marketAnalysisTimelineClient.getLatestAttempt()
    if (!alive.current) return
    const result = await marketAnalysisTimelineClient.requestInitialAnalysis(
      undefined,
      'refresh',
      undefined,
      analysisRunTargetModuleId(target)
    )
    if (!alive.current) return
    if (result.state !== 'queued') {
      // 没跑起来也是可判定的结果：原因走与看板同一张「原因 → 状态」表，句子由状态行说。
      setRequestState(analysisRequestStateForRefusal(result.reason))
      return
    }
    setRequestState(result.preparing === true ? 'preparing' : 'queued')
    await waitForThisRun(baseline?.id)
  }, [setRequestState, waitForThisRun])

  return { requestState, start }
}
