import { useCallback, useEffect, useState } from 'react'

import { intelligenceFuturesCrowdingClient } from '../../shared/ipc/intelligenceFuturesCrowdingClient'
import { futuresCrowdingReadGate, futuresCrowdingReadKey } from './futuresCrowdingReadGate'
import type { FootprintDensityResult } from '../../../contracts/footprintDensity'

/**
 * 足迹图这一行自己的读取状态（2026-12-07）。
 *
 * 与多空比同一套四态；**未配置或关掉不在这里判**——调用点拿到 `enabled=false` 就整行不渲染，
 * 这个 hook 也一次请求都不发。
 */
export type DashboardFootprintState =
  | Readonly<{ state: 'idle' }>
  | Readonly<{ state: 'loading' }>
  | Readonly<{ state: 'available'; result: Extract<FootprintDensityResult, { state: 'available' }> }>
  | Readonly<{ state: 'empty' }>
  | Readonly<{ state: 'unavailable'; failureCode?: string }>

export function useDashboardFootprint(input: Readonly<{ enabled: boolean; asset: 'btc' | 'eth' }>): Readonly<{
  state: DashboardFootprintState
  reload: () => void
}> {
  const [state, setState] = useState<DashboardFootprintState>({ state: 'idle' })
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
      futuresCrowdingReadKey('footprint', input.asset, asOf),
      () => intelligenceFuturesCrowdingClient.queryFootprintDensity({ asOf, asset: input.asset })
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
