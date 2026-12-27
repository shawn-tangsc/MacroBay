import { describe, expect, it } from 'vitest'

import type { SafeWebSearchProviderView, WebSearchSettings } from '@platform/ai/web-search/contracts/webSearchContracts'
import { createDefaultWebSearchSettings } from '@platform/ai/web-search/contracts/webSearchSettings'

import { platformText } from '../../../i18n/platformText'
import { resolveWebSearchAvailability } from './webSearchAvailability'

const labels = platformText['zh-CN'].webSearch

function provider(
  id: 'tavily' | 'exa' | 'fetch',
  overrides: Partial<SafeWebSearchProviderView> = {}
): SafeWebSearchProviderView {
  return {
    id,
    name: id,
    type: 'api',
    capabilities: id === 'fetch' ? [{ feature: 'fetchUrls' }] : [{ feature: 'searchKeywords', apiHost: 'https://example.test' }],
    enabled: true,
    apiHostByCapability: {},
    hasApiKey: true,
    apiKeyPreview: '',
    hasBasicAuth: false,
    defaultForCapabilities: [],
    phase: 0,
    implemented: true,
    ...overrides
  }
}

function settings(overrides: Partial<WebSearchSettings> = {}): WebSearchSettings {
  return {
    ...createDefaultWebSearchSettings(),
    defaultSearchProviderId: 'tavily',
    defaultFetchProviderId: 'fetch',
    ...overrides
  }
}

describe('renderer web search availability', () => {
  it('uses search.inChain for search availability rather than the removed search default', () => {
    const providers = [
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
      provider('fetch', { enabled: true })
    ]
    expect(resolveWebSearchAvailability(labels, settings(), providers, 'searchKeywords')).toEqual({ available: true })
  })

  it('reports the empty search chain when no provider has search.inChain', () => {
    const providers = [
      provider('tavily', {
        enabled: true,
        hasApiKey: true,
        search: { inChain: false, status: 'disabled', autoManaged: false }
      }),
      provider('fetch', { enabled: true })
    ]
    expect(resolveWebSearchAvailability(labels, settings(), providers, 'searchKeywords')).toEqual({
      available: false,
      message: labels.searchChainEmpty
    })
  })

  it('keeps fetch availability on the defaultFetchProviderId resolver path', () => {
    const providers = [
      provider('fetch', { enabled: false, hasApiKey: false })
    ]
    expect(resolveWebSearchAvailability(
      labels,
      settings({ providerOverrides: { fetch: { enabled: false } } }),
      providers,
      'fetchUrls'
    )).toEqual({
      available: false,
      providerId: 'fetch',
      message: labels.fetchUnavailableDisabled
    })
  })
})
