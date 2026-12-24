import { useEffect, useRef, useState } from 'react'
import { usePageActive } from '@platform/ui/shell/PageActivationContext'
import { QueryDeadlineError, queryReadDeadlineMs, withQueryDeadline } from '@platform/ui/async/queryDeadline'
import { logDashboardReadTrace } from './dashboardReadTrace'

import type { MacroRatesSnapshotView } from '@capabilities/macro-research/browser'
import type { MacroRatesSnapshotClient } from './readingClients'

/**
 * The rate rows are official **daily** closes: FRED publishes one observation per trading day, and a
 * new one cannot appear sooner than the market close. So this reads slowly — often enough to pick up
 * a new close during a session, rarely enough that a table of day-old figures is not repainted every
 * few seconds for nothing.
 */
export const macroRatesViewPolicy = Object.freeze({ settledQueryMs: 5 * 60_000 })

export type MacroRatesViewState = 'loading' | 'ready' | 'unavailable'

/**
 * 从**第一次挂载**算起的等待上限：到点无论读口有没有回，都落可重试的 `unavailable`。
 *
 * 旧写法是「首答前连续 3 轮没有答案才落终态」，而轮与轮之间隔 5 分钟、每轮又有 10 秒期限：
 * 10s + 5min + 10s + 5min + 10s ≈ 10 分 30 秒（2026-12-14 用户真机报「读了老半天」，15:09 重启
 * 到截图才 5 分钟，正落在这段里）。现在只认一个 10 秒墙钟，到点就是终态。
 *
 * 开始时刻放**模块级**而不是 `useState` / `useRef`：组件被重挂载、HMR、ErrorBoundary 重置都会清掉
 * 组件内的值，时钟一清，10 秒永远走不到（这正是同一天查到的第二个缺陷）。清除只有三种：
 * 一次读**拿到答案**（settle）、读者点重试、格被关掉。
 */
export const macroRatesLoadingCapMs = queryReadDeadlineMs

let pendingSince: number | undefined

/** 只给用例：清空跨挂载的等待起点，避免一个文件的时钟漏到下一个文件。 */
export function resetMacroRatesReadClockForTests(): void { pendingSince = undefined }

/**
 * Reads the daily rates snapshot for the 市场状态 table. No client, a failed call and an
 * `unavailable` answer all land on the same empty view, which the table renders as 未接入.
 */
export function useMacroRatesSnapshot({ client, disabled = false, refreshToken = 0 }: {
  client?: MacroRatesSnapshotClient
  /** 读者把 10Y 那一格关掉时为 true：不读、停在加载态。 */
  disabled?: boolean
  /** 刷新按钮：换一个值就重读同一份快照（表与图一起），不新开第二条读路径。 */
  refreshToken?: number
}): {
  snapshot: MacroRatesSnapshotView | undefined
  state: MacroRatesViewState
} {
  const [snapshot, setSnapshot] = useState<MacroRatesSnapshotView>()
  /** Read synchronously inside the poll's catch: a failed poll may not blank what is on screen. */
  const snapshotRef = useRef<MacroRatesSnapshotView>(undefined)
  const [state, setState] = useState<MacroRatesViewState>('loading')
  const lastRefreshToken = useRef(refreshToken)
  // 页签被切走时停读（2026-12-25 主进程事件循环排查）：隐藏页签里这一读没人看，还要排主进程的队。
  // 停的是「读」，不是「显示」——旧行留在 state 里，切回来 effect 重跑立刻补一次。
  const pageActive = usePageActive()
  useEffect(() => {
    if (!pageActive) {
      // 等待墙钟从切回来那一刻重新计：被藏起来的时间不算「读者在等」。
      pendingSince = undefined
      return
    }
    if (disabled) {
      // 第三次清除：格被关掉，这一读点不再等。
      pendingSince = undefined
      snapshotRef.current = undefined
      setSnapshot(undefined)
      setState('loading')
      logDashboardReadTrace({ card: 'ust-rates', phase: 'gate', gate: 'off' })
      return
    }
    if (!client) {
      pendingSince = undefined
      snapshotRef.current = undefined
      setSnapshot(undefined)
      setState('unavailable')
      logDashboardReadTrace({ card: 'ust-rates', phase: 'gate', gate: 'unreadable', reason: 'no-client' })
      return
    }
    // 第二次清除：读者按了刷新 —— 这是新的一次等待，从此刻重新计时。
    if (lastRefreshToken.current !== refreshToken) {
      lastRefreshToken.current = refreshToken
      pendingSince = Date.now()
      // 重试会把表清空（`setSnapshot(undefined)`）：ref 也要一起清，否则墙钟会把旧值当成
      // 「已经有答案」，重试后挂住的读永远不会落终态。
      snapshotRef.current = undefined
      setSnapshot(undefined)
      setState('loading')
    }
    // 第一次挂载时建时钟；重挂载时沿用，不从这一帧重新算。
    if (pendingSince === undefined) pendingSince = Date.now()
    const startedAtMs = pendingSince
    const sinceMountMs = (): number => Date.now() - startedAtMs
    let active = true
    /** 已有答案（成功或明确不可用）：墙钟不再改状态；迟到的成功答案仍可把它改成 ready。 */
    let settled = false
    let attempt = 0
    let timer: ReturnType<typeof setTimeout> | undefined
    let capTimer: ReturnType<typeof setTimeout> | undefined

    logDashboardReadTrace({ card: 'ust-rates', phase: 'mount', gate: 'pending', sinceMountMs: sinceMountMs() })
    logDashboardReadTrace({ card: 'ust-rates', phase: 'gate', gate: 'open', sinceMountMs: sinceMountMs() })

    /**
     * 墙钟：锚在第一次挂载的时刻。到点只要还没有答案就落 `unavailable`——这是终态但不封死读口：
     * 正在飞的那次读若随后成功，仍把状态直接改成 ready，不回跳 loading。
     */
    const armCap = (): void => {
      const remaining = Math.max(0, startedAtMs + macroRatesLoadingCapMs - Date.now())
      const fire = (): void => {
        if (!active || settled || snapshotRef.current !== undefined) return
        setState('unavailable')
        logDashboardReadTrace({
          card: 'ust-rates',
          phase: 'read-settle',
          gate: 'open',
          attempt,
          sinceMountMs: sinceMountMs(),
          ok: false,
          reason: 'card-deadline'
        })
      }
      if (remaining === 0) { fire(); return }
      capTimer = setTimeout(fire, remaining)
    }
    armCap()

    const poll = async (): Promise<void> => {
      attempt += 1
      const attemptNo = attempt
      const startedAt = Date.now()
      logDashboardReadTrace({ card: 'ust-rates', phase: 'read-start', gate: 'open', attempt: attemptNo, sinceMountMs: sinceMountMs() })
      let applied = false
      const settle = (result: MacroRatesSnapshotView): void => {
        if (!active || applied) return
        applied = true
        settled = true
        clearTimeout(capTimer)
        // 第一次清除：拿到了答案（无论 available / empty / unavailable）。迟到的成功也走这里。
        pendingSince = undefined
        snapshotRef.current = result
        setSnapshot(result)
        setState(result.state === 'unavailable' ? 'unavailable' : 'ready')
        logDashboardReadTrace({
          card: 'ust-rates',
          phase: 'read-settle',
          gate: 'open',
          attempt: attemptNo,
          sinceMountMs: sinceMountMs(),
          ok: result.state !== 'unavailable',
          reason: result.state,
          durationMs: Date.now() - startedAt
        })
      }
      const query = client.query()
      // 冷启动时主进程正忙，invoke 可能超过 10 秒才回。墙钟只能让界面先落可重试状态，
      // 已经发出的读不能丢：它稍后回来仍然要落成 ready（否则第一次进页面就一直是读不到）。
      void query.then((result) => { settle(result) }, () => undefined)
      try {
        settle(await withQueryDeadline(query))
      } catch (error) {
        if (!active) return
        const timedOut = error instanceof QueryDeadlineError
        logDashboardReadTrace({
          card: 'ust-rates',
          phase: 'read-settle',
          gate: 'open',
          attempt: attemptNo,
          sinceMountMs: sinceMountMs(),
          ok: false,
          reason: timedOut ? 'timeout' : 'error',
          durationMs: Date.now() - startedAt
        })
        // 读失败不在这里落终态：墙钟负责 10 秒上限（一次快速失败也按同一条上限走，
        // 不另造第三个判据）。有旧数据时保持旧行，下一轮恢复即回 ready。
        if (snapshotRef.current !== undefined) setState('ready')
      }
      if (!active) return
      // 超时/失败后不能等满 5 分钟才重读：主进程忙完就能恢复（每次 5 秒，成功后才回到日频节奏）。
      const retryMs = applied ? macroRatesViewPolicy.settledQueryMs : 5_000
      timer = setTimeout(() => { void poll() }, retryMs)
    }
    void poll()
    return () => {
      active = false
      clearTimeout(timer)
      clearTimeout(capTimer)
    }
  }, [client, disabled, refreshToken, pageActive])
  return { snapshot, state }
}
