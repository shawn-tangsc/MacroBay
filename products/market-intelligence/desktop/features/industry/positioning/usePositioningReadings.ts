import { useEffect, useState } from 'react'

import { useDashboardRatio } from '../../../pages/intelligence/useDashboardRatio'
import { useDashboardFootprint } from '../../../pages/intelligence/useDashboardFootprint'
import { useDashboardLiquidationOverlay } from '../../../pages/intelligence/useDashboardLiquidationOverlay'
import type { FootprintAsset } from '../../../../contracts/footprintDensity'

/**
 * 卡面那三份读数（多空比 / 成交密集带 / 清算层）与它们各自的重试冷却（2026-12-09）。
 *
 * 为什么单独成文件：这些是「谁读、开关归谁、失败后多久能再点」的状态，和卡面怎么排版无关；
 * 混在 `PositioningPanel` 里会把那个组件顶过体积上限，而它们又各自有一堆判据要单独验。
 *
 * 三条口径：
 * - **宿主给了结果就不再自己读**：卡面、抽屉、页面共用同一份，同一批数据读两次花的是共享额度；
 * - **开关只有一份**：宿主带 `enabled` / `setEnabled` 时开合归宿主（卡面与抽屉共用一个开关）；
 * - **冷却按「同一次失败」计**：被限流自动进冷却，重试之后是新的 attempt，重新从头计时。
 */
export const RETRY_COOLDOWN_MS = 60_000

/** 被限流（http-429）：文案换一句，并自动进冷却（把额度让给每小时采集），不许读者一直点。 */
const RATE_LIMITED = 'futures-crowding-rate-limited'

export type PositioningReadingsInput = Readonly<{
  ratioEnabled?: boolean
  footprintEnabled?: boolean
  ratioState?: ReturnType<typeof useDashboardRatio>
  footprintState?: ReturnType<typeof useDashboardFootprint>
  liquidationState?: ReturnType<typeof useDashboardLiquidationOverlay> & Readonly<{
    enabled?: boolean
    setEnabled?: (on: boolean) => void
  }>
  ratioAsset?: FootprintAsset
  onRatioAssetChange?: (asset: FootprintAsset) => void
}>

export type PositioningReadings = Readonly<{
  ratioAsset: FootprintAsset
  setRatioAsset: (asset: FootprintAsset) => void
  ratio: ReturnType<typeof useDashboardRatio>
  footprint: ReturnType<typeof useDashboardFootprint>
  footprintAsset: FootprintAsset
  setFootprintAsset: (asset: FootprintAsset) => void
  liquidation: ReturnType<typeof useDashboardLiquidationOverlay>
  liquidationOn: boolean
  setLiquidationOn: (on: boolean) => void
  /** 这一次失败是「被限流」：文案换一句，且自动进冷却。 */
  ratioLimited: boolean
  footprintLimited: boolean
  cooling: (at: number | undefined) => boolean
  ratioRetryAt: number | undefined
  footprintRetryAt: number | undefined
  /** 点重试：记下这一刻并重读（冷却从这一刻重新算）。 */
  retryRatio: () => void
  retryFootprint: () => void
}>

export function usePositioningReadings(input: PositioningReadingsInput): PositioningReadings {
  const [ownRatioAsset, setOwnRatioAsset] = useState<FootprintAsset>('btc')
  const ratioAsset = input.ratioAsset ?? ownRatioAsset
  const setRatioAsset = input.onRatioAssetChange ?? setOwnRatioAsset
  // 宿主已经读过就不在自己这边再读一次：同一份数据被两条路径各读一次，额度是共享的。
  const ownRatio = useDashboardRatio({ enabled: input.ratioState === undefined && input.ratioEnabled === true, asset: ratioAsset })
  const ratio = input.ratioState ?? ownRatio

  /**
   * 足迹图看哪一个资产、要不要叠清算层，是读者当场点的两件事，所以状态住在这里：
   * 读失败时这两颗也得点得动（图那一块只在 `available` 时才画得出来）。
   * 清算层**默认关**：它是模型估算的参考层，不开就一次请求都不发。
   */
  const [footprintAsset, setFootprintAsset] = useState<FootprintAsset>('btc')
  const [ownLiquidationOn, setOwnLiquidationOn] = useState(false)
  /**
   * 清算层开关只有一份：宿主提供了读取结果时，开关也归宿主（卡面与抽屉共用同一个开合），
   * 否则住在卡里。两处各存一份，会出现「抽屉开着、卡面说没开」。
   */
  const liquidationOn = input.liquidationState?.enabled ?? ownLiquidationOn
  const setLiquidationOn = input.liquidationState?.setEnabled ?? setOwnLiquidationOn

  const [ratioRetryAt, setRatioRetryAt] = useState<number | undefined>(undefined)
  const [footprintRetryAt, setFootprintRetryAt] = useState<number | undefined>(undefined)
  const [nowMs, setNowMs] = useState(() => Date.now())
  const cooling = (at: number | undefined): boolean => at !== undefined && nowMs - at < RETRY_COOLDOWN_MS
  useEffect(() => {
    if (ratioRetryAt === undefined && footprintRetryAt === undefined) return
    // 冷却结束自动恢复：一秒一跳，到点那一下就不再禁用。
    const timer = setInterval(() => { setNowMs(Date.now()) }, 1_000)
    return () => { clearInterval(timer) }
  }, [ratioRetryAt, footprintRetryAt])

  const ownFootprint = useDashboardFootprint({
    enabled: input.footprintState === undefined && input.footprintEnabled === true, asset: footprintAsset
  })
  const ownLiquidation = useDashboardLiquidationOverlay({
    enabled: input.liquidationState === undefined && input.footprintEnabled === true && liquidationOn,
    asset: footprintAsset
  })
  const footprint = input.footprintState ?? ownFootprint
  const liquidation = input.liquidationState ?? ownLiquidation

  const ratioLimited = ratio.state.state === 'unavailable' && ratio.state.failureCode === RATE_LIMITED
  const footprintLimited = footprint.state.state === 'unavailable' && footprint.state.failureCode === RATE_LIMITED
  useEffect(() => {
    if (ratioLimited) setRatioRetryAt(Date.now())
  }, [ratioLimited])
  useEffect(() => {
    if (footprintLimited) setFootprintRetryAt(Date.now())
  }, [footprintLimited])

  return {
    ratioAsset, setRatioAsset, ratio,
    footprint, footprintAsset, setFootprintAsset,
    liquidation, liquidationOn, setLiquidationOn,
    ratioLimited, footprintLimited,
    cooling, ratioRetryAt, footprintRetryAt,
    retryRatio: () => { setRatioRetryAt(Date.now()); ratio.reload() },
    retryFootprint: () => { setFootprintRetryAt(Date.now()); footprint.reload() }
  }
}
