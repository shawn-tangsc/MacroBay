import { useEffect, useRef } from 'react'
import type { ReactElement } from 'react'

import type { MacroRatesSnapshotView } from '../../../../contracts/macro/macroRatesSnapshotContracts'
import { UstYieldCurveCard } from './UstYieldCurveCard'
import { logDashboardReadTrace } from '../../../shared/ipc/dashboardReadTrace'

/**
 * 市场状态区里「国债收益率」这一段的装配：把页面手上的三样事实（快照、这三格读没读完、这一格有没有被读者打开）
 * 翻成卡片的三种状态，只在这一处翻。
 *
 * 为什么要单独一层：**「还没读完」不许冒充「没启用」**（用户真机两次白屏就在这一帧）。页面把
 * `settled` 交下来，这一层负责在没读完时**只封住还没到手的那部分**：快照已有行就交给卡片先画行
 * （卡片自己的图区会等），一条读数都没有时才整卡停在加载态。2026-12-14 用户报「读个本地也那么费劲」，
 * 旧写法是 `settled ? view.state : 'loading'` 直接整卡转圈，把已经到了的快照一起藏住。
 */
export type UstYieldCurveSectionProps = Readonly<{
  view: Readonly<{ snapshot?: MacroRatesSnapshotView; state: 'loading' | 'ready' | 'unavailable' }>
  /** 启用表/源状态这一轮是否已经回来。 */
  settled: boolean
  /** 这一格（10Y 那一行）在读者设置里是否打开。 */
  enabled: boolean
  resolveText: (key: string) => string
  refresh: () => void
  onEnable: () => void
}>

export function UstYieldCurveSection({
  view, settled, enabled, resolveText, refresh, onEnable
}: UstYieldCurveSectionProps): ReactElement {
  /** 首行渲染的 trace（只记时刻，不改任何可见行为）。 */
  const mountedAt = useRef(Date.now())
  const firstRowLogged = useRef(false)
  const hasReadings = view.snapshot?.state === 'available' && view.snapshot.readings.length > 0
  useEffect(() => {
    if (firstRowLogged.current || !hasReadings) return
    firstRowLogged.current = true
    logDashboardReadTrace({
      card: 'ust-rates',
      phase: 'first-row',
      gate: settled ? (enabled ? 'open' : 'off') : 'pending',
      sinceMountMs: Date.now() - mountedAt.current
    })
  }, [hasReadings, settled, enabled])
  return <UstYieldCurveCard
    snapshot={view.snapshot}
    state={settled ? view.state : 'loading'}
    sourceDisabled={settled && !enabled}
    resolveText={resolveText}
    onRefresh={refresh}
    onEnableSource={onEnable} />
}
