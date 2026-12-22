import { useState } from 'react'

import { useDashboardFootprint } from '../read/useDashboardFootprint'
import { useDashboardLiquidationOverlay } from '../read/useDashboardLiquidationOverlay'
import { useDashboardRatio } from '../read/useDashboardRatio'


/**
 * 多空比 / 成交密集带 / 清算层的**宿主读取**（2026-12-08）。
 *
 * 卡面、抽屉、页面那三行共用这一份结果：读在这里一次，三处只显示。
 * 单独成文件是因为看板页面已经顶到体积上限——加三行 hook 就会把基线顶爆；
 * 这一层也不含任何 UI，只是「读一次、分给三处」。
 *
 * 开关口径沿用页面原来那句：`positioningFigureRowVisible(decide('positioning','多空比'))`；
 * 清算层默认关（`enabled: false`），读者点开才读。
 */
export type CockpitLiquidationSource = ReturnType<typeof useDashboardLiquidationOverlay> & Readonly<{
  /** 清算层默认关：读者不点，一次请求都不发。 */
  enabled: boolean
  setEnabled: (on: boolean) => void
}>

export function useCockpitCardSources(enabled: boolean): Readonly<{
  asset: 'btc' | 'eth'
  setAsset: (asset: 'btc' | 'eth') => void
  ratio: ReturnType<typeof useDashboardRatio>
  footprint: ReturnType<typeof useDashboardFootprint>
  liquidation: CockpitLiquidationSource
}> {
  const [asset, setAsset] = useState<'btc' | 'eth'>('btc')
  // 清算层默认关；开关只有这一份，卡面与抽屉共用（两处各存一份就会各说各的）。
  const [liquidationOn, setLiquidationOn] = useState(false)
  const ratio = useDashboardRatio({ enabled, asset })
  const footprint = useDashboardFootprint({ enabled, asset })
  const liquidation = useDashboardLiquidationOverlay({ enabled: liquidationOn, asset })
  return {
    asset, setAsset, ratio, footprint,
    liquidation: { ...liquidation, enabled: liquidationOn, setEnabled: setLiquidationOn }
  }
}


/**
 * 页头 as-of：宿主已经算好「最新一条读数时刻」（7 天窗口按小时折叠，折叠点会早于真实读数，
 * 所以用它、不要用最后那个点）。没有就给 undefined，页头不写这一段，不拿别的时刻顶。
 */
export function cockpitCardAsOf(positioning: Readonly<{ newestReadingAt?: string }> | undefined): string | undefined {
  const at = positioning?.newestReadingAt
  return at === undefined || Number.isNaN(Date.parse(at)) ? undefined : at
}
