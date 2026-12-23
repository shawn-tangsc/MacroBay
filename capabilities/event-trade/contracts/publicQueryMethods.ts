/** 事件交易 · 公开读口方法名（唯一来源：IPC 通道、manifest 声明、渲染层 client 共用）。 */
export const EVENT_TRADE_PUBLIC_QUERY_METHODS = Object.freeze({
  queryCurrentEventTrades: 'eventTrade.currentTrades.query',
  queryEventTradeRecords: 'eventTrade.records.query',
  queryEventTradeDetail: 'eventTrade.detail.query',
  queryHomeEventTradeConclusionCard: 'eventTrade.homeConclusionCard.query',
  queryDxyHistory: 'eventTrade.dxyHistory.query',
  queryMacroReleases: 'eventTrade.macroReleases.query'
} as const)
