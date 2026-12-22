import type { DashboardPositioningViewState } from '../../../model/dashboardOpenInterestModel'

/**
 * 强平判定那一格的短词：用 positioning.signal 的口径（近 24 小时），
 * 四个状态词用仓库既有说法：没有命中 / 命中 / 读不到 / 数据不齐。
 */
export function dogDetailSignalWord(
  positioning: DashboardPositioningViewState,
  resolve: (key: string) => string
): string {
  if (positioning.state !== 'available') return resolve('cockpit.notConnected')
  switch (positioning.signal.state) {
    case 'alert': return resolve('dogDetail.dutyLiquidationHit')
    case 'insufficient': return resolve('dogDetail.dutyLiquidationInsufficient')
    case 'unreadable': return resolve('dogDetail.dutyLiquidationUnreadable')
    case 'hidden': return resolve('dogDetail.dutyLiquidationNoHit')
    default: return resolve('cockpit.notConnected')
  }
}
