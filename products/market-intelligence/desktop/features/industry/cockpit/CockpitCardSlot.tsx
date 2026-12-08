import { useMemo } from 'react'
import type { DashboardPositioningViewState } from '../../../pages/intelligence/dashboardOpenInterestModel'
import type { DashboardFundingRateHistoryState } from '../../../pages/intelligence/dashboardFundingRateHistoryModel'
import type { useDashboardRatio } from '../../../pages/intelligence/useDashboardRatio'
import type { useDashboardLiquidationOverlay } from '../../../pages/intelligence/useDashboardLiquidationOverlay'
import { useShellTimeFormat } from '@platform/ui/time/useShellTimeFormat'
import { cockpitCardView, cockpitRenderFromView } from './cockpitCardData'

import { CockpitCard } from './CockpitCard'
import { staticCockpitRender } from './cockpitStaticRender'
import type { CockpitCardText } from './cockpitText'

import './cockpitCard.css'

/**
 * 卡面挂载点（2026-12-08）：**第一阶段＝纯静态**。
 *
 * 用户 2026-12-08 定了两阶段：先把样式 1:1 还原（这一步一个请求都不发，读数与指针角就是定稿里的值），
 * 样式逐像素比对通过之后才接数据。所以这里只做一件事：把定稿那两套冻结值交给卡面。
 *
 * 第二阶段在这里换成四路真实读数（持仓 7 日序列 / 多空比 / 清算地图 / 费率历史），
 * 全部复用既有通道，不新增契约。
 */
export type CockpitCardSlotProps = Readonly<{
  text: CockpitCardText
  /** 资产由宿主持有：卡面与抽屉必须是同一份状态（技术文档 §4.2）。 */
  asset: 'btc' | 'eth'
  onAssetChange: (asset: 'btc' | 'eth') => void
  /** 打开抽屉；入口按钮的 ref 由宿主拿着，用于关闭后回焦。 */
  onOpen?: () => void
  entryRef?: React.RefObject<HTMLButtonElement | null>
  /** 宿主已读好的四份结果：卡面只显示，不再自己发请求（2026-12-08 第二笔）。 */
  positioning?: DashboardPositioningViewState
  funding?: DashboardFundingRateHistoryState
  ratio?: ReturnType<typeof useDashboardRatio>
  liquidation?: ReturnType<typeof useDashboardLiquidationOverlay>
  revision?: number
  now?: () => Date
}>

export function CockpitCardSlot(props: CockpitCardSlotProps): React.JSX.Element {
  const formatTime = useShellTimeFormat()
  // 有宿主数据就走实时；一段都没有才退回定稿冻结值（不带数据时的兜底，不再写死为常态）。
  const live = props.positioning !== undefined || props.funding !== undefined
    || props.ratio !== undefined || props.liquidation !== undefined
  const render = useMemo(() => {
    if (!live) return staticCockpitRender(props.asset, props.text)
    const view = cockpitCardView({
      asset: props.asset,
      ...(props.positioning?.state === 'available' ? { notionalSeries: props.asset === 'eth' ? props.positioning.eth : props.positioning.btc } : {}),
      ...(props.funding?.state === 'available' || props.funding?.state === 'partial'
        ? (() => {
            const series = props.asset === 'eth' ? props.funding?.eth : props.funding?.btc
            return series === undefined ? {} : { fundingSeries: series }
          })()
        : {}),
      ...(props.ratio?.state.state === 'available' ? { ratio: props.ratio.state.result } : {}),
      ...(props.liquidation?.state.state === 'available' ? { liquidation: props.liquidation.state.result } : {})
    })
    return cockpitRenderFromView(view, {
      notConnected: props.text.notConnected,
      range7d: props.text.range7d ?? '近 7 日 {range}',
      flowSubNotConnected: props.text.flowSubNotConnected
    }, formatTime)
  }, [live, props.asset, props.text, props.positioning, props.funding, props.ratio, props.liquidation, formatTime])
  return (
    <div className="mi-cockpit-card-slot">
      <CockpitCard
        render={render}
        text={props.text}
        asset={props.asset}
        onAssetChange={props.onAssetChange}
        {...(props.onOpen === undefined ? {} : { onOpen: props.onOpen })}
        {...(props.entryRef === undefined ? {} : { entryRef: props.entryRef })}
      />
    </div>
  )
}
