import { useCallback, useEffect, useState } from 'react'

import type { CockpitExtraProps } from '../cockpit/cockpitExtraData'
import { cockpitExtrasUnavailable } from '../cockpit/cockpitExtraData'
import { intelligenceCockpitExtrasClient } from './intelligenceCockpitExtrasClient'

/**
 * 详情页三块的读取（2026-12-09）：**进页面读一次、切资产再读一次**，不轮询、不加定时器。
 *
 * 这一份是库读（服务侧零网络），所以不需要开关：抽屉一打开就有数，没有就写未接。
 * 三块的状态原样往下传，渲染层不许把三块合成一句、也不许把 empty 写成 0。
 * `loading` 区分「首次/换资产后还没回来」与「读失败」：首帧不是错误态。
 */
export function useCockpitExtras(input: Readonly<{ enabled: boolean; asset: 'btc' | 'eth' }>): Readonly<{
  extras: CockpitExtraProps
  reload: () => void
  loading: boolean
}> {
  const [extras, setExtras] = useState<CockpitExtraProps>(cockpitExtrasUnavailable)
  const [loading, setLoading] = useState(input.enabled)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    if (!input.enabled) {
      setLoading(false)
      return
    }
    let cancelled = false
    setLoading(true)
    const asOf = new Date().toISOString()
    void intelligenceCockpitExtrasClient.queryCockpitExtras({ asOf, asset: input.asset })
      .then((result) => { if (!cancelled) { setExtras(result); setLoading(false) } })
      .catch(() => { if (!cancelled) { setExtras(cockpitExtrasUnavailable); setLoading(false) } })
    return () => { cancelled = true }
  }, [input.enabled, input.asset, attempt])

  const reload = useCallback(() => { setAttempt((value) => value + 1) }, [])
  return { extras, reload, loading }
}
