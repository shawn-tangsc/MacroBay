/**
 * 持仓聚合（技术设计 §4.2，B2-2）：
 * - 按连接读、按币种汇总：每个来源保留交易所/连接/钱包/原生符号/单位；不跨所合并符号；
 * - 未映射合约进 unmapped（不归币种、不进合计）；同口径合计见 portfolioTotals；
 * - 健康读取成功且确实没有该资产不算缺失；缺字段/null 不补 0。
 */
import type {
  AccountSnapshot,
  PortfolioAggregation,
  PortfolioCoinGroup,
  PortfolioDerivativeSource,
  PortfolioSlotInput,
  PortfolioUnmappedPosition,
  PortfolioUnsupportedPosition
} from '../contracts/portfolioSnapshot'
import { buildPortfolioConnections } from './portfolioConnections'
import { buildTotal, sideOf, type GroupDraft } from './portfolioTotals'

export function aggregatePortfolio(input: Readonly<{
  slots: readonly PortfolioSlotInput[]
  snapshots: readonly AccountSnapshot[]
  now: string
  pendingExchanges?: readonly Readonly<{ exchangeId: string }>[]
}>): PortfolioAggregation {
  const connections = buildPortfolioConnections(input)
  const snapshots = new Map(input.snapshots.map((snapshot) => [snapshot.connectionId, snapshot]))
  const views = new Map(connections.map((view) => [view.connectionId, view]))
  const groups = new Map<string, GroupDraft>()
  const unmapped: PortfolioUnmappedPosition[] = []
  const unsupported: PortfolioUnsupportedPosition[] = []
  const groupOf = (asset: string): GroupDraft => {
    const existing = groups.get(asset)
    if (existing !== undefined) return existing
    const created: GroupDraft = { asset, spot: [], long: [], short: [] }
    groups.set(asset, created)
    return created
  }

  for (const view of connections) {
    const snapshot = snapshots.get(view.connectionId)
    if (snapshot === undefined) continue
    for (const account of snapshot.accounts) {
      if (account.status !== 'ok') continue
      const wallet = account.wallet === undefined ? {} : { wallet: account.wallet }
      for (const balance of account.balances ?? []) {
        if (balance.asset.trim() === '') continue
        groupOf(balance.asset).spot.push(Object.freeze({
          exchangeId: view.exchangeId,
          connectionId: view.connectionId,
          nativeInstrumentId: balance.nativeInstrumentId,
          accountScope: account.accountScope,
          ...wallet,
          quantity: balance.total,
          availability: balance.total === null ? 'unavailable' : 'available',
          freshness: view.freshness,
          historical: view.historical,
          missingReasons: Object.freeze(balance.total === null ? ['missing-field' as const] : [])
        }))
      }
      for (const position of account.positions ?? []) {
        const side = sideOf(position.positionSide)
        if (position.missingReasons.includes('unsupported-market')) {
          unsupported.push(Object.freeze({
            exchangeId: view.exchangeId,
            connectionId: view.connectionId,
            nativeInstrumentId: position.nativeInstrumentId,
            accountScope: account.accountScope,
            ...wallet,
            side,
            nativeQuantity: position.nativeQuantity,
            nativeQuantityUnit: position.nativeQuantityUnit,
            markPrice: position.markPrice,
            unrealizedPnl: position.unrealizedPnl,
            missingReasons: Object.freeze([...position.missingReasons])
          }))
          continue
        }
        if (position.baseAsset === null) {
          unmapped.push(Object.freeze({
            exchangeId: view.exchangeId,
            connectionId: view.connectionId,
            nativeInstrumentId: position.nativeInstrumentId,
            accountScope: account.accountScope,
            ...wallet,
            side,
            nativeQuantity: position.nativeQuantity,
            nativeQuantityUnit: position.nativeQuantityUnit,
            unrealizedPnl: position.unrealizedPnl,
            missingReasons: Object.freeze([...position.missingReasons])
          }))
          continue
        }
        const source: PortfolioDerivativeSource = Object.freeze({
          exchangeId: view.exchangeId,
          connectionId: view.connectionId,
          nativeInstrumentId: position.nativeInstrumentId,
          accountScope: account.accountScope,
          ...wallet,
          side,
          quantity: position.quantity,
          quantityUnit: position.quantityUnit,
          nativeQuantity: position.nativeQuantity,
          nativeQuantityUnit: position.nativeQuantityUnit,
          contractSize: position.contractSize,
          notional: position.notional,
          initialMargin: position.initialMargin,
          unrealizedPnl: position.unrealizedPnl,
          markPrice: position.markPrice,
          entryPrice: position.entryPrice,
          liquidationPrice: position.liquidationPrice,
          leverage: position.leverage,
          marginAsset: position.marginAsset,
          availability: position.availability,
          freshness: view.freshness,
          historical: view.historical,
          missingReasons: position.missingReasons
        })
        const group = groupOf(position.baseAsset)
        if (side === 'short') group.short.push(source)
        else group.long.push(source)
      }
    }
  }

  const coinGroups: PortfolioCoinGroup[] = []
  for (const group of groups.values()) {
    coinGroups.push(Object.freeze({
      asset: group.asset,
      spotSources: Object.freeze(group.spot),
      longSources: Object.freeze(group.long),
      shortSources: Object.freeze(group.short),
      spotTotal: buildTotal({
        kind: 'spot', group, slots: input.slots, views, snapshots,
        ...(input.pendingExchanges === undefined ? {} : { pendingExchanges: input.pendingExchanges })
      }),
      longNotionalTotal: buildTotal({
        kind: 'long', group, slots: input.slots, views, snapshots,
        ...(input.pendingExchanges === undefined ? {} : { pendingExchanges: input.pendingExchanges })
      }),
      shortNotionalTotal: buildTotal({
        kind: 'short', group, slots: input.slots, views, snapshots,
        ...(input.pendingExchanges === undefined ? {} : { pendingExchanges: input.pendingExchanges })
      })
    }))
  }
  return Object.freeze({
    connections,
    coinGroups: Object.freeze(coinGroups),
    unmapped: Object.freeze(unmapped),
    unsupported: Object.freeze(unsupported)
  })
}
