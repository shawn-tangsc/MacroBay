/**
 * 每连接持仓视图（技术设计 §4.2）：新鲜度唯一计算、可用性与历史数据标记。
 * 只读聚合：不写库、不补 0；快照缺失/失败/停用各自有明确 availability 与原因。
 */
import type { AccountSnapshot } from '../contracts/portfolioSnapshot'
import type { PortfolioConnectionView, PortfolioSlotInput } from '../contracts/portfolioSnapshot'
import type { PortfolioAvailability, ReasonCode } from '../contracts/states'
import { computeFreshness } from './freshness'

export function buildPortfolioConnections(input: Readonly<{
  slots: readonly PortfolioSlotInput[]
  snapshots: readonly AccountSnapshot[]
  now: string
}>): readonly PortfolioConnectionView[] {
  const byConnection = new Map(input.snapshots.map((snapshot) => [snapshot.connectionId, snapshot]))
  const views: PortfolioConnectionView[] = []
  for (const slot of input.slots) {
    const snapshot = slot.connectionId === null ? undefined : byConnection.get(slot.connectionId)
    if (!slot.configured && snapshot === undefined) continue
    const connectionId = slot.connectionId ?? snapshot?.connectionId
    if (connectionId === undefined) continue
    const historical = snapshot !== undefined && (!slot.configured || !slot.enabled)
    const lastErrorCode = slot.lastErrorCode ?? slot.failureCode ?? null
    const freshness = computeFreshness(slot.effectivePolicy, snapshot?.observedAt ?? null, input.now)
    const missingReasons: ReasonCode[] = []
    const add = (reason: ReasonCode): void => {
      if (!missingReasons.includes(reason)) missingReasons.push(reason)
    }
    let availability: PortfolioAvailability
    if (snapshot === undefined) {
      if (lastErrorCode !== null) {
        availability = 'unavailable'
        add(lastErrorCode)
      } else {
        availability = 'never-synced'
        add(slot.enabled ? 'not-yet-synced' : 'not-enabled')
      }
    } else {
      for (const reason of snapshot.missingReasons) add(reason)
      if (lastErrorCode !== null) add(lastErrorCode)
      if (freshness === 'stale') add('stale-snapshot')
      if (historical) availability = 'stale'
      else if (snapshot.status === 'unavailable') availability = 'unavailable'
      else if (lastErrorCode !== null) availability = 'stale'
      else if (snapshot.status === 'partial') availability = 'partial'
      else if (freshness === 'stale') availability = 'stale'
      else availability = 'fresh'
    }
    views.push(Object.freeze({
      connectionId,
      exchangeId: slot.exchangeId,
      displayName: slot.displayName,
      observedAt: snapshot?.observedAt ?? null,
      fetchedAt: snapshot?.fetchedAt ?? null,
      freshness,
      availability,
      snapshotStatus: snapshot?.status ?? null,
      accounts: snapshot?.accounts ?? Object.freeze([]),
      missingReasons: Object.freeze(missingReasons),
      lastErrorCode,
      historical
    }))
  }
  return Object.freeze(views)
}
