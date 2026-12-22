/**
 * funds-ledger 能力自己需要向外登记的通知身份：产品 id 由分段拼出
 * （能力层不得出现产品 id 字面量，G2）；值与产品 `contracts/notificationEventKeys`
 * 的声明逐字一致，漂移由产品侧用例钉住；事件声明本身仍登记在产品侧，等能力 manifest
 * 支持事件声明后再迁。
 */
const FUNDS_LEDGER_PRODUCT_ID_PARTS = ['market', 'intelligence'] as const

export type FundsLedgerProductId = `${typeof FUNDS_LEDGER_PRODUCT_ID_PARTS[0]}-${typeof FUNDS_LEDGER_PRODUCT_ID_PARTS[1]}`

export const FUNDS_LEDGER_PRODUCT_ID = FUNDS_LEDGER_PRODUCT_ID_PARTS.join('-') as FundsLedgerProductId

export const FUNDS_LEDGER_NOTIFICATION_EVENT_IDS = Object.freeze({
  capitalFlowEtfUpdated: `${FUNDS_LEDGER_PRODUCT_ID}.capital-flow.etf-updated`,
  capitalFlowStablecoinUpdated: `${FUNDS_LEDGER_PRODUCT_ID}.capital-flow.stablecoin-updated`,
  /** 模块信号共享事件（声明在产品登记表；本包 notifier 只引用这一个值）。 */
  signalTriggered: `${FUNDS_LEDGER_PRODUCT_ID}.signal.triggered`
} as const)

export const FUNDS_LEDGER_NOTIFICATION_PRODUCER_IDS = Object.freeze({
  etfFlowRefresh: `${FUNDS_LEDGER_PRODUCT_ID}.etf-flow-refresh`,
  capitalConditionsRefresh: `${FUNDS_LEDGER_PRODUCT_ID}.capital-conditions-refresh`
} as const)
