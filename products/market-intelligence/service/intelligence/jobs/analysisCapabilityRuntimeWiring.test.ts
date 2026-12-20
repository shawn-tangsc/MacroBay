import { afterEach, describe, expect, it } from 'vitest'

import {
  configureFundsLedgerRuntime,
  fundsLedgerRuntimeConfigured
} from '@capabilities/funds-ledger'
import {
  configureIntelligenceRuntime,
  intelligenceRuntimeConfigured
} from '@capabilities/intelligence'
import {
  configureMarketOpenRuntime,
  marketOpenRuntimeConfigured
} from '@capabilities/market-open'
import {
  configureMarketWatchRuntime,
  marketWatchRuntimeConfigured
} from '@capabilities/market-watch'
import {
  configureSentimentRuntime,
  sentimentRuntimeConfigured
} from '@capabilities/sentiment'

import { configureAnalysisCapabilityRuntimes } from './analysisCapabilityRuntimeWiring'

const asOf = '2026-12-20T00:00:00.000Z'

function resetAll(): void {
  configureMarketOpenRuntime(undefined)
  configureMarketWatchRuntime(undefined)
  configureSentimentRuntime(undefined)
  configureFundsLedgerRuntime(undefined)
  configureIntelligenceRuntime(undefined)
}

afterEach(resetAll)

describe('analysis capability runtime wiring', () => {
  it('injects each delivered capability runtime exactly once from the product assembly', () => {
    resetAll()
    configureAnalysisCapabilityRuntimes({
      now: () => asOf,
      idFactory: () => 'mi-es-1',
      publicQueryService: {} as never,
      pipeline: {} as never,
      repository: {} as never
    })
    expect(marketOpenRuntimeConfigured()).toBe(true)
    expect(marketWatchRuntimeConfigured()).toBe(true)
    expect(sentimentRuntimeConfigured()).toBe(true)
    expect(fundsLedgerRuntimeConfigured()).toBe(true)
    expect(intelligenceRuntimeConfigured()).toBe(true)
  })
})
