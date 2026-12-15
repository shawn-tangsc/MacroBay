import { useCallback, useEffect, useState } from 'react'

import { intelligenceFuturesCrowdingClient } from '../../shared/ipc/intelligenceFuturesCrowdingClient'
import { futuresCrowdingReadGate, futuresCrowdingReadKey } from './futuresCrowdingReadGate'
import type { LongShortRatioResult } from '../../../contracts/longShortRatio'

/**
 * 多空比这一行自己的读取状态（2026-12-07）。
 *
 * 四态与看板其它行一致：`loading` / `available` / `empty` / `unavailable`。
 * **未配置或关掉**不在这里判——那是 `futuresCrowdingRowState` 的事，调用点拿到 `hidden` 就整行不渲染，
 * 一次请求都不会发（`enabled` 为 false 时这个 hook 直接不读）。
 */
export type DashboardRatioState =
  | Readonly<{ state: 'idle' }>
  | Readonly<{ state: 'loading' }>
  | Readonly<{ state: 'available'; result: Extract<LongShortRatioResult, { state: 'available' }> }>
  | Readonly<{ state: 'empty' }>
  | Readonly<{ state: 'unavailable'; failureCode?: string }>

export function useDashboardRatio(input: Readonly<{ enabled: boolean; asset: 'btc' | 'eth' }>): Readonly<{
  state: DashboardRatioState
  reload: () => void
}> {
  const [state, setState] = useState<DashboardRatioState>({ state: 'idle' })
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    if (!input.enabled) {
      setState({ state: 'idle' })
      return
    }
    let cancelled = false
    setState({ state: 'loading' })
    const asOf = new Date().toISOString()
    // 走合并器：来回切资产不该把 10 次/分的额度打穿（一轮最多 6 次）。
    void futuresCrowdingReadGate.read(
      futuresCrowdingReadKey('ratio', input.asset, asOf),
      () => intelligenceFuturesCrowdingClient.queryLongShortRatio({ asOf, asset: input.asset })
    )
      .then((result) => {
        if (cancelled) return
        if (result.state === 'available') setState({ state: 'available', result })
        else if (result.state === 'empty') setState({ state: 'empty' })
        else setState({ state: 'unavailable', ...(result.state === 'unavailable' ? { failureCode: result.failureCode } : {}) })
      })
      .catch(() => {
        if (!cancelled) setState({ state: 'unavailable' })
      })
    return () => { cancelled = true }
  }, [input.enabled, input.asset, attempt])

  const reload = useCallback(() => { setAttempt((value) => value + 1) }, [])
  return { state, reload }
}
