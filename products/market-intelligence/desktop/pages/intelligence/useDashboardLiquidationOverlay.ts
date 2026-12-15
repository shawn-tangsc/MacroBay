import { useCallback, useEffect, useState } from 'react'

import { intelligenceFuturesCrowdingClient } from '../../shared/ipc/intelligenceFuturesCrowdingClient'
import { futuresCrowdingReadGate, futuresCrowdingReadKey } from './futuresCrowdingReadGate'
import type { LiquidationMapReferenceResult } from '../../../contracts/liquidationMapReference'

/**
 * 清算参考层自己的读取状态（2026-12-07）。
 *
 * 这一层**默认关**：`enabled` 为 false 时一次请求都不发——它是模型估算的参考层，
 * 读者不开就不该为它花一次请求。三态与卡片其它行一致：`loading` / `available` / `empty` / `unavailable`；
 * 「读不到」由行内给具名缺口（`liquidationUnavailable`），不许画一层空的带。
 */
export type DashboardLiquidationState =
  | Readonly<{ state: 'idle' }>
  | Readonly<{ state: 'loading' }>
  | Readonly<{ state: 'available'; result: Extract<LiquidationMapReferenceResult, { state: 'available' }> }>
  | Readonly<{ state: 'empty' }>
  | Readonly<{ state: 'unavailable'; failureCode?: string }>

export function useDashboardLiquidationOverlay(input: Readonly<{ enabled: boolean; asset: 'btc' | 'eth' }>): Readonly<{
  state: DashboardLiquidationState
  reload: () => void
}> {
  const [state, setState] = useState<DashboardLiquidationState>({ state: 'idle' })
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
      futuresCrowdingReadKey('liquidation-map', input.asset, asOf),
      () => intelligenceFuturesCrowdingClient.queryLiquidationMapReference({ asOf, asset: input.asset })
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
