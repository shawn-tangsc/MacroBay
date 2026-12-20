import { describe, expect, it } from 'vitest'

import {
  FUNDS_LEDGER_NOTIFICATION_EVENT_IDS,
  FUNDS_LEDGER_NOTIFICATION_PRODUCER_IDS
} from './fundsLedgerIdentity'

/**
 * 身份串必须与产品 `contracts/notificationEventKeys` / 通知生产者登记的既有值逐字一致：
 * 事件改名或拼错会让去重键与既有通知对不上，而能力层不 import 产品表，只能在这里钉住。
 */
describe('funds-ledger notification identity', () => {
  it('keeps the capital-flow event ids the product registry declares', () => {
    expect(FUNDS_LEDGER_NOTIFICATION_EVENT_IDS.capitalFlowEtfUpdated)
      .toBe('market-intelligence.capital-flow.etf-updated')
    expect(FUNDS_LEDGER_NOTIFICATION_EVENT_IDS.capitalFlowStablecoinUpdated)
      .toBe('market-intelligence.capital-flow.stablecoin-updated')
    expect(FUNDS_LEDGER_NOTIFICATION_EVENT_IDS.signalTriggered)
      .toBe('market-intelligence.signal.triggered')
  })

  it('keeps the existing producer ids', () => {
    expect(FUNDS_LEDGER_NOTIFICATION_PRODUCER_IDS.etfFlowRefresh)
      .toBe('market-intelligence.etf-flow-refresh')
    expect(FUNDS_LEDGER_NOTIFICATION_PRODUCER_IDS.capitalConditionsRefresh)
      .toBe('market-intelligence.capital-conditions-refresh')
  })
})
