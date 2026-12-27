import { describe, expect, it } from 'vitest'

import { createDefaultWebSearchSettings } from '../contracts/webSearchSettings'
import type { WebSearchProviderId, WebSearchSettings } from '../contracts/webSearchContracts'
import {
  buildSearchProviderChain,
  nextMonthlyQuotaRetryAt,
  quotaRetryAtForPreset,
  searchProviderChainOrder
} from './searchProviderChain'

function settingsWith(
  overrides: WebSearchSettings['providerOverrides']
): WebSearchSettings {
  return { ...createDefaultWebSearchSettings(), providerOverrides: overrides }
}

const allKeys = (ids: readonly WebSearchProviderId[]) => (id: WebSearchProviderId): boolean => ids.includes(id)

describe('search provider chain', () => {
  it('keeps the approved fixed free-provider order', () => {
    expect(searchProviderChainOrder).toEqual(['searxng', 'exa', 'bocha', 'tavily', 'jina'])
  })

  it('builds in-chain members in fixed order with 1-based positions', () => {
    const settings = settingsWith({
      jina: { enabled: true },
      bocha: { enabled: true },
      exa: { enabled: true },
      tavily: { enabled: true },
      searxng: { enabled: true }
    })
    const chain = buildSearchProviderChain({
      settings,
      hasApiKey: allKeys(['exa', 'bocha', 'tavily', 'jina']),
      deepSeekActive: false
    })
    expect(chain).toEqual([
      { providerId: 'searxng', position: 1, autoManaged: false },
      { providerId: 'exa', position: 2, autoManaged: false },
      { providerId: 'bocha', position: 3, autoManaged: false },
      { providerId: 'tavily', position: 4, autoManaged: false },
      { providerId: 'jina', position: 5, autoManaged: false }
    ])
  })

  it('skips disabled, unconfigured, keyless and unimplemented providers', () => {
    const settings = settingsWith({
      exa: { enabled: true },
      tavily: { enabled: false },
      searxng: { enabled: true },
      bocha: { enabled: true },
      zhipu: { enabled: true },
      jina: { enabled: true }
    })
    const chain = buildSearchProviderChain({
      settings,
      hasApiKey: allKeys(['tavily', 'bocha', 'zhipu', 'jina']),
      deepSeekActive: false
    })
    expect(chain.map((member) => member.providerId)).toEqual(['searxng', 'bocha', 'jina'])
    expect(chain.map((member) => member.position)).toEqual([1, 2, 3])
  })

  it('inserts DeepSeek after the free chain only when model activation is active', () => {
    const settings = settingsWith({
      exa: { enabled: true },
      tavily: { enabled: true }
    })
    const active = buildSearchProviderChain({
      settings,
      hasApiKey: allKeys(['exa', 'tavily']),
      deepSeekActive: true
    })
    expect(active).toEqual([
      { providerId: 'exa', position: 1, autoManaged: false },
      { providerId: 'tavily', position: 2, autoManaged: false },
      { providerId: 'deepseek', position: 3, autoManaged: true }
    ])

    const inactive = buildSearchProviderChain({
      settings,
      hasApiKey: allKeys(['exa', 'tavily']),
      deepSeekActive: false
    })
    expect(inactive.map((member) => member.providerId)).toEqual(['exa', 'tavily'])

    const onlyDeepSeek = buildSearchProviderChain({
      settings: settingsWith({}),
      hasApiKey: () => false,
      deepSeekActive: true
    })
    expect(onlyDeepSeek).toEqual([{ providerId: 'deepseek', position: 1, autoManaged: true }])
  })

  it('computes the next internal monthly retryAt at the 1st 00:05 UTC', () => {
    expect(nextMonthlyQuotaRetryAt('2026-12-15T10:00:00.000Z')).toBe('2027-01-01T00:05:00.000Z')
    expect(nextMonthlyQuotaRetryAt('2027-01-01T00:04:59.000Z')).toBe('2027-01-01T00:05:00.000Z')
    expect(nextMonthlyQuotaRetryAt('2027-01-01T00:05:00.000Z')).toBe('2027-02-01T00:05:00.000Z')
  })

  it('computes an internal retryAt only for monthly-scheduled providers', () => {
    expect(quotaRetryAtForPreset('tavily', '2026-12-15T10:00:00.000Z')).toBe('2027-01-01T00:05:00.000Z')
    expect(quotaRetryAtForPreset('exa', '2026-12-15T10:00:00.000Z')).toBe('2027-01-01T00:05:00.000Z')
    expect(quotaRetryAtForPreset('bocha', '2026-12-15T10:00:00.000Z')).toBeUndefined()
    expect(quotaRetryAtForPreset('jina', '2026-12-15T10:00:00.000Z')).toBeUndefined()
  })
})
