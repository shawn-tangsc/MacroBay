import { useMemo } from 'react'
import type { DashboardPositioningViewState } from '../../model/dashboardOpenInterestModel'
import type { PositioningCells } from '../../model/dashboardPositioningSourceState'
import type { useDashboardRatio } from '../read/useDashboardRatio'
import type { useDashboardLiquidationOverlay } from '../read/useDashboardLiquidationOverlay'
import { useDerivativesText } from '../../i18n'
import type { DashboardFundingRateHistoryState } from '../../model/dashboardFundingRateHistoryModel'
import { useShellTimeFormat } from '@platform/ui/time/useShellTimeFormat'
import { useStateViewText } from '@platform/ui/components/state'
import type { PositioningCellState } from '../../model/dashboardPositioningSourceState'
import { cockpitCardInputs, cockpitCardView } from './cockpitCardData'
import { cockpitRenderFromView } from './cockpitCardRender'
import { cockpitCardStatusTone } from './cockpitCardStatusTone'

import { CockpitCard } from './CockpitCard'
import { staticCockpitRender } from './cockpitStaticRender'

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
  /** 资产由宿主持有：卡面与抽屉必须是同一份状态（技术文档 §4.2）。 */
  asset: 'btc' | 'eth'
  onAssetChange: (asset: 'btc' | 'eth') => void
  /** 打开抽屉；入口按钮的 ref 由宿主拿着，用于关闭后回焦。 */
  onOpen?: () => void
  /** 卡头警告灯的读数状态由这里算，卡面只管画。 */
  entryRef?: React.RefObject<HTMLButtonElement | null>
  /** 宿主已读好的四份结果：卡面只显示，不再自己发请求（2026-12-08 第二笔）。 */
  positioning?: DashboardPositioningViewState
  /**
   * 两格的可用性（页面用 `projectPositioningCells` 判过）：格关了 / 源关了 / 没配置 / 读不到。
   * 卡面据此写「未启用 / 没配置 / 没读到」，不再把这些都写成「未接」（那是「读失败」的说法）。
   */
  cells?: PositioningCells
  funding?: DashboardFundingRateHistoryState
  ratio?: ReturnType<typeof useDashboardRatio>
  liquidation?: ReturnType<typeof useDashboardLiquidationOverlay>
  /** 宿主给的行可用性（多空比 / 清算层）：没配置 / 没启用 / 读不到；缺省时由 idle 落「未接」。 */
  ratioCell?: PositioningCellState
  liquidationCell?: PositioningCellState
  /**
   * 实时现价（子鼠卡同一份行情快照）。宿主读好交进来，卡面只显示，不自己发请求。
   * 没有就写未接——不许拿清算快照的 `lastPrice` 顶替现价（那是采集时刻的价）。
   */
  quote?: Readonly<{ price: number }>
  revision?: number
  now?: () => Date
}>

export function CockpitCardSlot(props: CockpitCardSlotProps): React.JSX.Element {
  const formatTime = useShellTimeFormat()
  const { text: copy } = useDerivativesText()
  const text = copy.cockpit
  const resolveStateText = useStateViewText()
  // 有宿主数据就走实时；一段都没有才退回定稿冻结值（不带数据时的兜底，不再写死为常态）。
  const live = props.positioning !== undefined || props.funding !== undefined
    || props.ratio !== undefined || props.liquidation !== undefined
  const render = useMemo(() => {
    if (!live) return staticCockpitRender(props.asset, text)
    // 取输入这一步与抽屉共用（`cockpitCardInputs`）：两处各写一段判据，就会各算一套读数。
    const view = cockpitCardView(cockpitCardInputs({
      asset: props.asset,
      ...(props.positioning === undefined ? {} : { positioning: props.positioning }),
      ...(props.funding === undefined ? {} : { funding: props.funding }),
      ...(props.ratio === undefined ? {} : { ratio: props.ratio }),
      ...(props.liquidation === undefined ? {} : { liquidation: props.liquidation }),
      ...(props.quote === undefined ? {} : { quote: props.quote }),
      ...(props.cells === undefined ? {} : { cells: props.cells }),
      ...(props.ratioCell === undefined ? {} : { ratioCell: props.ratioCell }),
      ...(props.liquidationCell === undefined ? {} : { liquidationCell: props.liquidationCell })
    }))
    return cockpitRenderFromView(view, {
      ...text,
      stateLoading: resolveStateText('ui.state.loading'),
      stateError: resolveStateText('ui.state.error'),
      stateEmpty: resolveStateText('ui.state.empty')
    }, formatTime)
  }, [live, props.asset, text, props.positioning, props.funding, props.ratio, props.liquidation, props.quote, props.cells, props.ratioCell, props.liquidationCell, formatTime, resolveStateText])
  /**
   * 卡头警告灯的四档（用户 2026-12-09 定，ui-rules §5）：**四路（持仓、费率、多空比、清算）
   * 全部调不通才红**；部分不通/部分未接/旧读数黄；全通且新绿；全部未接灰。
   *
   * 判据收在 `cockpitCardStatusTone` 一个纯函数里，而且看的是**这四份源状态**，
   * 不再拿「某个槽位渲染成了未接」回推——那样费率、多空比、清算坏掉时灯不会变，
   * 只有持仓坏却红，判据写错了对象。
   * 颜色只是提示，读屏靠 `aria-label` 的状态词（闭集 `ui.cardStatus.*`）。
   */
  /**
   * 读者自己关掉的格**不判红**：关掉是「没启用」，不是「坏了」。
   * 页面在这一格关掉时把 hook 停在 `unavailable`（终态、不再用加载中冒充），
   * 直接喂给灯就是红灯——那是把读者的设置说成故障（2026-12-15）。
   */
  const cellsOff = props.cells !== undefined
    && (props.cells.oi === 'disabled' || props.cells.oi === 'missing')
    && (props.cells.funding === 'disabled' || props.cells.funding === 'missing')
  const tone = cellsOff
    ? 'muted'
    : cockpitCardStatusTone({
    ...(props.positioning === undefined ? {} : { positioning: props.positioning }),
    ...(props.funding === undefined ? {} : { funding: props.funding }),
    ...(props.ratio === undefined ? {} : { ratio: props.ratio }),
    ...(props.liquidation === undefined ? {} : { liquidation: props.liquidation })
    })
  /**
   * 多空比那三个数的**真实状态**（2026-12-09 用户：三个数都成了「未接」）。
   *
   * 写进 DOM 是为了真机能一眼读出是哪一种，而不是让所有人对着一句「未接」猜：
   * `absent`（宿主没传这份源）/ `loading` / `available` / `empty`（读到了但窗口里没有点）
   * / `unavailable:<failureCode>`（读失败，码来自服务侧）。屏上仍只写「未接」，不写字句。
   */
  const ratioState = props.ratio === undefined
    ? 'absent'
    : props.ratio.state.state === 'unavailable'
      ? `unavailable:${props.ratio.state.failureCode ?? 'unknown'}`
      : props.ratio.state.state
  /**
   * 费率这一格的真实状态（与多空比那条同一个写法）：`absent`（宿主没传）/
   * `cell-*`（格没配置、没启用、没读到）/ `loading` / `empty` / `partial` / `available`
   * / `unavailable:<码>`。屏上仍是短词，这里给真机一个能一眼读出的钩子。
   */
  const fundingCell = props.cells?.funding
  const fundingState = fundingCell === 'missing'
    ? 'cell-missing'
    : fundingCell === 'disabled'
      ? (props.cells?.sources?.funding === undefined ? 'cell-disabled' : 'source-disabled')
      : fundingCell === 'unreadable'
        ? 'cell-unreadable'
        : props.funding === undefined
          ? 'absent'
          : props.funding.state === 'unavailable'
            ? 'unavailable'
            : props.funding.state
  return (
    <div className="mi-cockpit-card-slot" data-cockpit-ratio-state={ratioState} data-cockpit-funding-state={fundingState}>
      <CockpitCard
        render={render}
        fallback={!live}
        tone={tone}
        asset={props.asset}
        onAssetChange={props.onAssetChange}
        {...(props.onOpen === undefined ? {} : { onOpen: props.onOpen })}
        {...(props.entryRef === undefined ? {} : { entryRef: props.entryRef })}
      />
    </div>
  )
}
