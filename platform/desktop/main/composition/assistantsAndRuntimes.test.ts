import { describe, expect, it } from 'vitest'

import type { SafeWebSearchProviderView, WebSearchSettings } from '../../../ai/web-search/contracts/webSearchContracts'
import { createDefaultWebSearchSettings } from '../../../ai/web-search/contracts/webSearchSettings'
import type { createWebSearchService } from '../../../ai/web-search/runtime/WebSearchService'
import { createAssistantsAndRuntimes } from './assistantsAndRuntimes'

function provider(
  id: 'tavily' | 'exa' | 'fetch' | 'deepseek',
  overrides: Partial<SafeWebSearchProviderView> = {}
): SafeWebSearchProviderView {
  return {
    id,
    name: id,
    type: 'api',
    capabilities: id === 'fetch' ? [{ feature: 'fetchUrls' }] : [{ feature: 'searchKeywords', apiHost: 'https://example.test' }],
    enabled: true,
    apiHostByCapability: id === 'fetch' ? {} : { searchKeywords: 'https://example.test' },
    hasApiKey: false,
    apiKeyPreview: '',
    hasBasicAuth: false,
    defaultForCapabilities: id === 'fetch' ? ['fetchUrls'] : [],
    phase: 0,
    implemented: true,
    ...overrides
  }
}

function service(settings: WebSearchSettings, providers: SafeWebSearchProviderView[]) {
  return {
    getSettings: async () => settings,
    listProviderViews: async () => providers
  } as unknown as ReturnType<typeof createWebSearchService>
}

describe('web search readiness projection', () => {
  it('is ready when any provider is in the search chain even if the old default search provider is disabled', async () => {
    const settings = createDefaultWebSearchSettings()
    const runtimes = createAssistantsAndRuntimes({
      webSearchService: service(settings, [
        provider('tavily', {
          enabled: false,
          hasApiKey: false,
          search: { inChain: false, status: 'disabled', autoManaged: false }
        }),
        provider('exa', {
          enabled: true,
          hasApiKey: true,
          search: { inChain: true, position: 1, status: 'available', autoManaged: false }
        }),
        provider('fetch', {
          enabled: true,
          search: undefined
        })
      ])
    })
    await expect(runtimes.isAgentWebSearchProviderReady()).resolves.toBe(true)
  })

  it('is not ready when the old default search provider looks enabled but nothing is in the chain', async () => {
    const settings = createDefaultWebSearchSettings()
    const runtimes = createAssistantsAndRuntimes({
      webSearchService: service(settings, [
        provider('tavily', {
          enabled: true,
          hasApiKey: true,
          search: { inChain: false, status: 'disabled', autoManaged: false }
        }),
        provider('fetch', { enabled: true })
      ])
    })
    await expect(runtimes.isAgentWebSearchProviderReady()).resolves.toBe(false)
  })

  it('still requires the default fetch provider to be enabled', async () => {
    const settings = createDefaultWebSearchSettings()
    const runtimes = createAssistantsAndRuntimes({
      webSearchService: service(settings, [
        provider('exa', {
          enabled: true,
          hasApiKey: true,
          search: { inChain: true, position: 1, status: 'available', autoManaged: false }
        }),
        provider('fetch', { enabled: false })
      ])
    })
    await expect(runtimes.isAgentWebSearchProviderReady()).resolves.toBe(false)
  })

  it('accepts an auto-managed DeepSeek member without any web-search credential', async () => {
    const settings = createDefaultWebSearchSettings()
    const runtimes = createAssistantsAndRuntimes({
      webSearchService: service(settings, [
        provider('deepseek', {
          enabled: false,
          hasApiKey: false,
          search: { inChain: true, position: 1, status: 'available', autoManaged: true }
        }),
        provider('fetch', { enabled: true })
      ])
    })
    await expect(runtimes.isAgentWebSearchProviderReady()).resolves.toBe(true)
  })
})
