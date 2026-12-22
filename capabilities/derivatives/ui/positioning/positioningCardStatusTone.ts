import type { CardStatusLightTone } from '@platform/ui/components/card-status-light'

import type { DashboardPositioningViewState } from '../../model/dashboardOpenInterestModel'
import type { DashboardFundingRateHistoryState } from '../../model/dashboardFundingRateHistoryModel'
import type { DashboardRatioState } from '../read/useDashboardRatio'
import type { DashboardFootprintState } from '../read/useDashboardFootprint'
import type { PositioningCellState, PositioningCells } from '../../model/dashboardPositioningSourceState'
import {
  cardSourceReadiness,
  cardSourceTone,
  type CardSourceReadiness
} from '../shared/cardSourceStatusTone'

/**
 * 戌狗·永续持仓与资金费率这张卡的卡头灯（用户 2026-12-09 定，ui-rules §5）。
 *
 * 四路源：**持仓、费率、多空比、足迹**。卡头原来没有灯；判据与合约驾驶舱共用
 * `cardSourceTone`，这里只负责把这四路投影成就绪度：
 *
 * - 持仓/费率两格的「未配置 / 未启用」来自格级投影（`cells`），不要拿「这次读到没有」冒充：
 *   一格没启用时它一次请求都没发，`cells` 已经把它判成 `disabled` / `missing`；
 * - 多空比/足迹两行没开时 hook 停在 `idle`（一次请求都没发）→ 未接；
 * - `empty` 是「确实没有」，不是「拿不到」：不判红、也不当新数据，落黄档；
 * - 旧读数只认持仓那份 `staleSince` 这个真实字段，不为别的三路编一个 stale。
 */
export type PositioningCardSourceInput = Readonly<{
  positioning: DashboardPositioningViewState
  funding: DashboardFundingRateHistoryState
  /** 两格的源可用性（判定在 `projectPositioningCells`）；不传 = 两格都可用。 */
  cells?: PositioningCells
  ratio: DashboardRatioState
  footprint: DashboardFootprintState
}>

export function positioningCardStatusTone(input: PositioningCardSourceInput): CardStatusLightTone {
  return cardSourceTone([
    cellReadiness(input.cells?.oi) ?? positioningReadiness(input.positioning),
    cellReadiness(input.cells?.funding) ?? cardSourceReadiness(input.funding.state),
    cardSourceReadiness(input.ratio.state),
    cardSourceReadiness(input.footprint.state)
  ])
}

export type PositioningSeriesCardSourceInput = Readonly<{
  positioning: DashboardPositioningViewState
  funding: DashboardFundingRateHistoryState
  cells?: PositioningCells
}>

/**
 * 看板戌狗卡（2026-12-22 内容替换后）只展示持仓、费率两路源：灯判据同源收窄到这两路，
 * 不再把卡上已看不到的多空比 / 清算算进来——否则那两路坏掉会把灯染红黄。
 */
export function positioningSeriesCardStatusTone(input: PositioningSeriesCardSourceInput): CardStatusLightTone {
  return cardSourceTone([
    cellReadiness(input.cells?.oi) ?? positioningReadiness(input.positioning),
    cellReadiness(input.cells?.funding) ?? cardSourceReadiness(input.funding.state)
  ])
}

/** 格级判定压过读数状态：没配/没启用的格这一次根本没读。 */
function cellReadiness(cell: PositioningCellState | undefined): CardSourceReadiness | undefined {
  if (cell === 'missing' || cell === 'disabled') return 'not-connected'
  if (cell === 'unreadable') return 'failed'
  return undefined
}

function positioningReadiness(state: DashboardPositioningViewState): CardSourceReadiness {
  return state.state === 'available'
    ? cardSourceReadiness('available', state.staleSince !== undefined)
    : cardSourceReadiness(state.state)
}
