import type {
  AnalysisDomain, MarketAnalysisDomainAccess, MarketAnalysisDomainAdmission
} from '@capabilities/briefing/browser'
import { crossAssetMethods } from '@capabilities/shared-contracts'
import { macroMarketSnapshotPublicPolicy } from '../contracts/macroMarketSnapshotContracts'

/**
 * market-watch 在分析来源访问矩阵里拥有的行（§4.1.19 ①）：跨资产域行、美元/黄金宏观市场源行，
 * 以及持仓源上挂到跨资产查询的那条 IPC 引用。
 *
 * 整张矩阵的拼装仍归产品/平台聚合；这里只交属于本能力的数据，方法名与 IPC 名都取自已登记的
 * 契约（`crossAssetMethods` / `macroMarketSnapshotPublicPolicy`），不另抄一份字面量。
 */
export const marketWatchCrossAssetDomainAccess: Readonly<
  Pick<MarketAnalysisDomainAccess, 'domain' | 'sourceIds' | 'admission' | 'publicQueryMethods' | 'ipcMethods'>
> = Object.freeze({
  domain: 'cross-asset',
  sourceIds: Object.freeze(['realmarketapi-market', 'binance-futures-positioning']),
  admission: 'connected-but-not-agent-tool',
  publicQueryMethods: Object.freeze(['queryCrossAssetSnapshot']),
  ipcMethods: Object.freeze([crossAssetMethods.query])
})

export type MarketWatchSourceAccessRow = Readonly<{
  sourceId: string
  domains: readonly AnalysisDomain[]
  admission: MarketAnalysisDomainAdmission
  publicQueryMethods: readonly string[]
  ipcMethods: readonly string[]
  agentToolAvailable: boolean
  autoTriggerAllowed: boolean
  caveats: readonly string[]
}>

/** 美元/黄金市场快照所在的源行（`twelve-data-market`，宏观域）。 */
export const marketWatchMacroMarketSourceAccess: MarketWatchSourceAccessRow = Object.freeze({
  sourceId: 'twelve-data-market',
  domains: Object.freeze(['macro'] as const),
  admission: 'production-ready',
  publicQueryMethods: Object.freeze(['queryMacroMarketSnapshot']),
  ipcMethods: Object.freeze([macroMarketSnapshotPublicPolicy.method]),
  agentToolAvailable: true,
  autoTriggerAllowed: false,
  caveats: Object.freeze([
    macroMarketSnapshotPublicPolicy.caveats.syntheticDollarIndex,
    macroMarketSnapshotPublicPolicy.caveats.providerTimeSeries
  ])
})

/** 持仓源行上归本能力的跨资产 IPC 引用（整行仍归持仓/费率那条线）。 */
export const marketWatchCrossAssetSourceIpcReference = Object.freeze({
  sourceId: 'binance-futures-positioning',
  ipcMethods: Object.freeze([crossAssetMethods.query])
})
