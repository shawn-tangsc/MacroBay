/**
 * 合约驾驶舱的殿表面入口（C7-2）：只收 `{ onClose, returnFocusTo? }`。
 *
 * 默认 BTC / 7 天窗口；多空比、足迹与清算读数走本包既有的 `useDashboard*` 读口，
 * 再把状态直接交给 `CockpitDrawer` —— 殿宿主不需要知道这些数据怎么取。
 */
import { useState } from 'react'

import type { OpenInterestWindow } from '../../contracts/openInterestHistory'
import { useDashboardFootprint } from '../read/useDashboardFootprint'
import { useDashboardLiquidationOverlay } from '../read/useDashboardLiquidationOverlay'
import { useDashboardRatio } from '../read/useDashboardRatio'
import { CockpitDrawer } from './CockpitDrawer'

export type CockpitSurfaceProps = Readonly<{
  onClose: () => void
  returnFocusTo?: HTMLElement | null
}>

export function CockpitSurface({ onClose, returnFocusTo }: CockpitSurfaceProps): React.ReactElement {
  const [asset, setAsset] = useState<'btc' | 'eth'>('btc')
  const [window, setWindow] = useState<OpenInterestWindow>('7d')
  const [liquidationOn, setLiquidationOn] = useState(false)
  const ratio = useDashboardRatio({ enabled: true, asset })
  const footprint = useDashboardFootprint({ enabled: true, asset })
  const liquidation = useDashboardLiquidationOverlay({ enabled: liquidationOn, asset })
  return (
    <CockpitDrawer
      asset={asset}
      onAssetChange={setAsset}
      window={window}
      onWindowChange={setWindow}
      ratio={ratio}
      footprint={footprint}
      liquidation={{ ...liquidation, enabled: liquidationOn, setEnabled: setLiquidationOn }}
      onClose={onClose}
      returnFocusTo={returnFocusTo}
    />
  )
}
