import type { CardStatusLightTone } from '@platform/ui/components/card-status-light'

import type { DashboardPositioningViewState } from '../../../pages/intelligence/dashboardOpenInterestModel'
import type { DashboardFundingRateHistoryState } from '../../../pages/intelligence/dashboardFundingRateHistoryModel'
import type { DashboardRatioState } from '../../../pages/intelligence/useDashboardRatio'
import type { DashboardLiquidationState } from '../../../pages/intelligence/useDashboardLiquidationOverlay'
import {
  cardSourceReadiness,
  cardSourceTone,
  type CardSourceReadiness
} from '../shared/cardSourceStatusTone'

/**
 * 戌狗·合约驾驶舱这张卡的卡头灯（用户 2026-12-09 定，ui-rules §5）。
 *
 * 四路源：**持仓、资金费率、多空比、清算**。旧实现只看 `positioning.state === 'unavailable'`
 * 就判红，于是费率/多空比/清算三路一起坏灯还是绿的，而只有持仓坏却红——判据写错了对象。
 *
 * 四档由 `cardSourceTone` 统一算，这里只负责把四份宿主读数投影成就绪度：
 * - `unavailable` → 调不通；`idle`（多空比/清算没启用，一次请求都没发）→ 未接；
 * - `empty`（确实没有）不判成「拿不到」，但也不当「数据新」——落到黄档；
 * - `partial`（只读到一腿）是降级，黄档；
 * - 持仓带 `staleSince` 时是旧读数，黄档；其余三份状态没有旧数据字段，不另造一个。
 */
export type CockpitCardSourceInput = Readonly<{
  positioning?: DashboardPositioningViewState
  funding?: DashboardFundingRateHistoryState
  ratio?: Readonly<{ state: DashboardRatioState }>
  liquidation?: Readonly<{ state: DashboardLiquidationState }>
}>

export function cockpitCardStatusTone(input: CockpitCardSourceInput): CardStatusLightTone {
  return cardSourceTone([
    positioningReadiness(input.positioning),
    input.funding === undefined ? 'not-connected' : cardSourceReadiness(input.funding.state),
    input.ratio === undefined ? 'not-connected' : cardSourceReadiness(input.ratio.state.state),
    input.liquidation === undefined ? 'not-connected' : cardSourceReadiness(input.liquidation.state.state)
  ])
}

function positioningReadiness(state: DashboardPositioningViewState | undefined): CardSourceReadiness {
  if (state === undefined) return 'not-connected'
  return state.state === 'available'
    ? cardSourceReadiness('available', state.staleSince !== undefined)
    : cardSourceReadiness(state.state)
}
