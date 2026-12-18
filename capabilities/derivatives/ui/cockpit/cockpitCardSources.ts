import { useState } from 'react'

import { useDashboardFootprint } from '../read/useDashboardFootprint'
import { useDashboardLiquidationOverlay } from '../read/useDashboardLiquidationOverlay'
import { useDashboardRatio } from '../read/useDashboardRatio'
import type { DerivativesReadRuntime } from '../read/readRuntime'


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

export function useCockpitCardSources(readRuntime: DerivativesReadRuntime, enabled: boolean): Readonly<{
  asset: 'btc' | 'eth'
  setAsset: (asset: 'btc' | 'eth') => void
  ratio: ReturnType<typeof useDashboardRatio>
  footprint: ReturnType<typeof useDashboardFootprint>
  liquidation: CockpitLiquidationSource
  /**
   * **卡面中表专用**的一份清算读取（2026-12-09 用户拍板）。
   *
   * 与上面那个开关分开：页面「清算层」仍默认关，这里**进页面读一次、切资产再读一次**，
   * 不轮询、不加定时器。读口本身是库优先（`mi_futures_liquidation_snapshot` 有该资产的行就返回、零网络），
   * 库空才回落现取；两次调用之间由 `futuresCrowdingReadGate` 按 `liquidation-map:资产:小时` 合并，
   * 所以「卡面 + 抽屉 + 页面」同时要也不会放大请求。
   *
   * 接上后：中表两针两读数、价位尺整块、OBS 的现价一起回来。
   */
  cardLiquidation: ReturnType<typeof useDashboardLiquidationOverlay>
}> {
  const [asset, setAsset] = useState<'btc' | 'eth'>('btc')
  // 清算层默认关；开关只有这一份，卡面与抽屉共用（两处各存一份就会各说各的）。
  const [liquidationOn, setLiquidationOn] = useState(false)
  const ratio = useDashboardRatio(readRuntime, { enabled, asset })
  const footprint = useDashboardFootprint(readRuntime, { enabled, asset })
  const liquidation = useDashboardLiquidationOverlay(readRuntime, { enabled: liquidationOn, asset })
  // 卡面中表：常开、只读一次；页面开关与它无关。
  const cardLiquidation = useDashboardLiquidationOverlay(readRuntime, { enabled: true, asset })
  return {
    asset, setAsset, ratio, footprint, cardLiquidation,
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
