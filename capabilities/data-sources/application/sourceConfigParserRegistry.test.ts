import { afterEach, describe, expect, it, vi } from 'vitest'

import type { IntelligenceSourceDefinition } from '../schema/intelligenceSource'
import {
  registerSourceConfigParser,
  resetSourceConfigParsersForTests
} from './sourceConfigParserRegistry'
import {
  resetUnregisteredSourceConfigParserLogForTests,
  resolveRuntimeConfig
} from './sourceRuntimeConfig'

function definitionOf(sourceId: string): IntelligenceSourceDefinition {
  return {
    sourceId,
    displayName: 'Test Source',
    sourceGroup: 'mainstream-news',
    adapterType: 'rest-api-poller',
    executionMode: 'polling',
    authMode: 'none',
    category: 'mainstream-news',
    trustLevel: 'high',
    language: 'en',
    defaultCollectionPreset: 'balanced',
    defaultRetentionMode: 'balanced',
    defaultScopePolicy: 'all',
    supportsSentiment: false,
    supportsRunNow: true,
    supportsReplay: true,
    collectionOwner: 'adapter',
    sourceSpecificFields: [],
    visibility: 'visible',
    parserStrategy: 'test-v1',
    adapterConfig: {},
    sourceKind: 'mixed-news-hub',
    applicabilityMode: 'global',
    focusMarkets: ['global-macro'],
    readiness: 'live'
  }
}

const sourceItems = { get: () => ({ collection: 'adapter' }) as never, all: () => [] }

afterEach(() => {
  resetSourceConfigParsersForTests()
  resetUnregisteredSourceConfigParserLogForTests()
  vi.restoreAllMocks()
})

describe('source config parser registry (G11-1 injection boundary)', () => {
  it('unregistered source uses generic config and logs the missing parser marker', () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined)
    const config = resolveRuntimeConfig({ definition: definitionOf('generic-test-source') }, sourceItems)
    expect(config.collectionPreset).toBe('balanced')
    expect(config.pollingIntervalSec).toBe(10 * 60)
    expect(log.mock.calls.map((call) => String(call[0])).join('\n'))
      .toContain('MI_SOURCE_CONFIG_PARSER_UNREGISTERED')
  })

  it('a registered parser owns the preset and polling interval; undefined passes to the next parser', () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined)
    registerSourceConfigParser(() => undefined)
    registerSourceConfigParser(({ definition }) => definition.sourceId === 'special-test-source'
      ? { collectionPreset: 'frequent', pollingIntervalSec: 123 }
      : undefined)
    const config = resolveRuntimeConfig({ definition: definitionOf('special-test-source') }, sourceItems)
    expect(config.collectionPreset).toBe('frequent')
    expect(config.pollingIntervalSec).toBe(123)
    expect(log).not.toHaveBeenCalled()
  })

  it('a matched parser may explicitly mean "no polling interval" (manual/stream) without falling back', () => {
    registerSourceConfigParser(({ definition }) => definition.sourceId === 'no-poll-test-source'
      ? { collectionPreset: 'manual', pollingIntervalSec: undefined }
      : undefined)
    const config = resolveRuntimeConfig({ definition: definitionOf('no-poll-test-source') }, sourceItems)
    expect(config.collectionPreset).toBe('manual')
    expect(config.pollingIntervalSec).toBeUndefined()
  })
})
