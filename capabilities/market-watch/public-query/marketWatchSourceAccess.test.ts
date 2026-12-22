import { describe, expect, it } from 'vitest'

import { crossAssetMethods } from '@capabilities/shared-contracts'
import {
  marketWatchCrossAssetDomainAccess, marketWatchCrossAssetSourceIpcReference, marketWatchMacroMarketSourceAccess
} from './marketWatchSourceAccess'

describe('market-watch source access rows', () => {
  it('owns the cross-asset domain row and points its IPC at the registered contract method', () => {
    expect(marketWatchCrossAssetDomainAccess).toMatchObject({
      domain: 'cross-asset',
      admission: 'connected-but-not-agent-tool',
      sourceIds: ['realmarketapi-market', 'binance-futures-positioning']
    })
    expect(marketWatchCrossAssetDomainAccess.ipcMethods).toEqual([crossAssetMethods.query])
  })

  it('owns the twelve-data-market source row with its two caveats and agent tool flag', () => {
    expect(marketWatchMacroMarketSourceAccess).toMatchObject({
      sourceId: 'twelve-data-market',
      domains: ['macro'],
      admission: 'production-ready',
      agentToolAvailable: true,
      autoTriggerAllowed: false
    })
    expect(marketWatchMacroMarketSourceAccess.caveats).toEqual(['synthetic-dollar-index', 'provider-time-series'])
  })

  it('only claims its cross-asset IPC reference on the shared positioning source row', () => {
    expect(marketWatchCrossAssetSourceIpcReference).toEqual({
      sourceId: 'binance-futures-positioning',
      ipcMethods: [crossAssetMethods.query]
    })
  })
})
