import { afterEach, describe, expect, it } from 'vitest'

import {
  configureDerivativesRuntime,
  derivativesRuntimeConfigured
} from '@capabilities/derivatives'
import {
  configureEventWatchRuntime,
  eventWatchRuntimeConfigured
} from '@capabilities/event-watch'
import {
  configureFundsLedgerRuntime,
  fundsLedgerRuntimeConfigured
} from '@capabilities/funds-ledger'
import {
  configureIntelligenceRuntime,
  configureIntelligenceServicePorts,
  intelligenceRuntimeConfigured
} from '@capabilities/intelligence'
import {
  configureMacroResearchRuntime,
  macroResearchRuntimeConfigured
} from '@capabilities/macro-research'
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
  configureDerivativesRuntime(undefined)
  configureEventWatchRuntime(undefined)
  configureSentimentRuntime(undefined)
  configureFundsLedgerRuntime(undefined)
  configureIntelligenceRuntime(undefined)
  configureIntelligenceServicePorts(undefined)
  configureMacroResearchRuntime(undefined)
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
      repository: {} as never,
      newsJudgementOf: undefined
    })
    expect(marketOpenRuntimeConfigured()).toBe(true)
    expect(marketWatchRuntimeConfigured()).toBe(true)
    expect(derivativesRuntimeConfigured()).toBe(true)
    expect(eventWatchRuntimeConfigured()).toBe(true)
    expect(sentimentRuntimeConfigured()).toBe(true)
    expect(fundsLedgerRuntimeConfigured()).toBe(true)
    expect(intelligenceRuntimeConfigured()).toBe(true)
    expect(macroResearchRuntimeConfigured()).toBe(true)
  })
})
