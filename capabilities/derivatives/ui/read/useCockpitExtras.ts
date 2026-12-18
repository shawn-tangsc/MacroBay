import { useCallback, useEffect, useState } from 'react'

import type { CockpitExtraProps } from '../cockpit/cockpitExtraData'
import { cockpitExtrasUnavailable } from '../cockpit/cockpitExtraData'
import type { DerivativesReadRuntime } from './readRuntime'

/**
 * 抽屉三块的读取（2026-12-09）：**进页面读一次、切资产再读一次**，不轮询、不加定时器。
 *
 * 这一份是库读（服务侧零网络），所以不需要开关：抽屉一打开就有数，没有就写未接。
 * 三块的状态原样往下传，渲染层不许把三块合成一句、也不许把 empty 写成 0。
 */
export function useCockpitExtras(readRuntime: DerivativesReadRuntime, input: Readonly<{ enabled: boolean; asset: 'btc' | 'eth' }>): Readonly<{
  extras: CockpitExtraProps
  reload: () => void
}> {
  const [extras, setExtras] = useState<CockpitExtraProps>(cockpitExtrasUnavailable)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    if (!input.enabled) return
    let cancelled = false
    const asOf = new Date().toISOString()
    void readRuntime.extrasClient.queryCockpitExtras({ asOf, asset: input.asset })
      .then((result) => { if (!cancelled) setExtras(result) })
      .catch(() => { if (!cancelled) setExtras(cockpitExtrasUnavailable) })
    return () => { cancelled = true }
  }, [readRuntime.extrasClient, input.enabled, input.asset, attempt])

  const reload = useCallback(() => { setAttempt((value) => value + 1) }, [])
  return { extras, reload }
}
