import { afterEach, describe, expect, it } from 'vitest'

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
  configureMarketWatchRuntime(undefined)
  configureSentimentRuntime(undefined)
}

afterEach(resetAll)

describe('analysis capability runtime wiring', () => {
  it('injects each delivered capability runtime exactly once from the product assembly', () => {
    resetAll()
    configureAnalysisCapabilityRuntimes({
      now: () => asOf,
      idFactory: () => 'mi-es-1',
      publicQueryService: {} as never
    })
    expect(marketWatchRuntimeConfigured()).toBe(true)
    // sentiment 已改由平台统一 CapabilityRuntimePorts 配置（platformCapabilities），产品装配不再注入。
    expect(sentimentRuntimeConfigured()).toBe(false)
  })
})
