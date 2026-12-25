/** 事件交易 · 公开读口方法名（唯一来源：IPC 通道、manifest 声明、渲染层 client 共用）。 */
export const EVENT_TRADE_PUBLIC_QUERY_METHODS = Object.freeze({
  queryCurrentEventTrades: 'eventTrade.currentTrades.query',
  queryEventTradeRecords: 'eventTrade.records.query',
  queryEventTradeDetail: 'eventTrade.detail.query',
  queryHomeEventTradeConclusionCard: 'eventTrade.homeConclusionCard.query',
  queryDxyHistory: 'eventTrade.dxyHistory.query',
  queryMacroReleases: 'eventTrade.macroReleases.query',
  /** 月度/季度期权到期日程（只读，供到期前 24 小时 / 到期后 4 小时短窗提醒）。 */
  queryEventTradeExpiries: 'eventTrade.expiries.query',
  /** 申猴交接接收后的两类队列（确认事件 / 线索）；只读已落库的事件工作。 */
  queryEventTradeQueues: 'eventTrade.queues.query',
  /** 「判断要做、执行不了」记录（不是建议；不进纸面 / 命中率 / 通知）。 */
  queryEventTradeExecutionBlocks: 'eventTrade.executionBlocks.query',
  /** 按 eventKey 读最新预案（可持续刷新；empty=确实没有，unavailable=读不到）。 */
  queryEventTradePlan: 'eventTrade.plan.query'
} as const)
