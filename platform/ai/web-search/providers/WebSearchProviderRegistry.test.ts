import { describe, expect, it } from 'vitest'

import { createWebSearchProviderRegistry } from './WebSearchProviderRegistry'
import { webSearchProviderPresets } from './webSearchProviderPresets'

describe('web search provider registry', () => {
  it('keeps preset ids unique and declares phase-zero provider capabilities', () => {
    const ids = webSearchProviderPresets.map((provider) => provider.id)

    expect(new Set(ids).size).toBe(ids.length)
    expect(webSearchProviderPresets.find((provider) => provider.id === 'tavily')).toMatchObject({
      phase: 0,
      capabilities: [{ feature: 'searchKeywords', apiHost: 'https://api.tavily.com' }]
    })
    expect(webSearchProviderPresets.find((provider) => provider.id === 'fetch')).toMatchObject({
      phase: 0,
      capabilities: [{ feature: 'fetchUrls' }]
    })
  })

  it('creates drivers only for implemented providers', () => {
    const registry = createWebSearchProviderRegistry()

    expect(registry.createDriver({ providerId: 'fetch', capability: 'fetchUrls', apiHost: '', secrets: {} })).toMatchObject({
      providerId: 'fetch'
    })
    for (const providerId of ['exa', 'bocha', 'deepseek'] as const) {
      expect(
        registry.createDriver({ providerId, capability: 'searchKeywords', apiHost: 'https://example.test', secrets: {} }),
        providerId
      ).toMatchObject({ providerId })
    }
    expect(() =>
      registry.createDriver({ providerId: 'zhipu', capability: 'searchKeywords', apiHost: 'https://open.bigmodel.cn', secrets: {} })
    ).toThrow(/unsupported_provider/)
  })

  it('exposes new provider metadata and implemented phases', () => {
    expect(webSearchProviderPresets.find((provider) => provider.id === 'exa')).toMatchObject({
      phase: 0,
      requiresApiKey: true,
      quotaResetSchedule: 'monthly',
      capabilities: [{ feature: 'searchKeywords', apiHost: 'https://api.exa.ai' }]
    })
    expect(webSearchProviderPresets.find((provider) => provider.id === 'bocha')).toMatchObject({
      phase: 0,
      requiresApiKey: true,
      capabilities: [{ feature: 'searchKeywords', apiHost: 'https://api.bocha.cn' }]
    })
    expect(webSearchProviderPresets.find((provider) => provider.id === 'deepseek')).toMatchObject({
      phase: 0,
      autoManagedByModelProvider: 'deepseek',
      capabilities: [{ feature: 'searchKeywords', apiHost: 'https://api.deepseek.com' }]
    })
    expect(webSearchProviderPresets.find((provider) => provider.id === 'searxng')).toMatchObject({ requiresApiKey: false })
    expect(webSearchProviderPresets.find((provider) => provider.id === 'fetch')).toMatchObject({ requiresApiKey: false })
    expect(webSearchProviderPresets.find((provider) => provider.id === 'tavily')).toMatchObject({
      requiresApiKey: true,
      quotaResetSchedule: 'monthly'
    })
    expect(webSearchProviderPresets.find((provider) => provider.id === 'jina')).toMatchObject({ requiresApiKey: true })
  })
})
