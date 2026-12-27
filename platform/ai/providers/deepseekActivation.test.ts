import { describe, expect, it, vi } from 'vitest'

import { resolveDeepSeekActivation } from './deepseekActivation'

const provider = (
  over: Partial<{ id: string; enabled: boolean; apiKeyAvailability: 'unverified' | 'available' | 'unavailable' }> = {}
) => ({
  id: 'deepseek',
  enabled: true,
  apiKeyAvailability: 'unverified' as const,
  ...over
})

describe('DeepSeek activation resolution', () => {
  it('returns the trimmed model key when the DeepSeek provider is enabled and readable', async () => {
    const result = await resolveDeepSeekActivation({
      getProviderState: async () => ({ providers: [provider()] }),
      revealApiKey: async () => '  model-key  '
    })
    expect(result).toEqual({ active: true, apiKey: 'model-key' })
  })

  it('still reads the vault when apiKeyAvailability is unverified, available or unavailable', async () => {
    for (const availability of ['unverified', 'available', 'unavailable'] as const) {
      const revealApiKey = vi.fn(async () => 'model-key')
      const result = await resolveDeepSeekActivation({
        getProviderState: async () => ({ providers: [provider({ apiKeyAvailability: availability })] }),
        revealApiKey
      })
      expect(result, availability).toEqual({ active: true, apiKey: 'model-key' })
      expect(revealApiKey, availability).toHaveBeenCalledWith('deepseek')
    }
  })

  it('reports no-provider when DeepSeek is absent and never reveals a key', async () => {
    const revealApiKey = vi.fn(async () => 'not-used')
    const result = await resolveDeepSeekActivation({
      getProviderState: async () => ({ providers: [{ id: 'other', enabled: true }] }),
      revealApiKey
    })
    expect(result).toEqual({ active: false, reason: 'no-provider' })
    expect(revealApiKey).not.toHaveBeenCalled()
    expect(JSON.stringify(result)).not.toContain('not-used')
  })

  it('reports disabled when DeepSeek is present but switched off and never reveals a key', async () => {
    const revealApiKey = vi.fn(async () => 'not-used')
    const result = await resolveDeepSeekActivation({
      getProviderState: async () => ({ providers: [provider({ enabled: false })] }),
      revealApiKey
    })
    expect(result).toEqual({ active: false, reason: 'disabled' })
    expect(revealApiKey).not.toHaveBeenCalled()
  })

  it('reports key-unreadable for a missing, empty or whitespace-only key', async () => {
    for (const revealed of [null, '', '   ']) {
      const result = await resolveDeepSeekActivation({
        getProviderState: async () => ({ providers: [provider()] }),
        revealApiKey: async () => revealed
      })
      expect(result, String(revealed)).toEqual({ active: false, reason: 'key-unreadable' })
    }
  })

  it('reports key-unreadable when reading the vault throws, without returning key material', async () => {
    const result = await resolveDeepSeekActivation({
      getProviderState: async () => ({ providers: [provider()] }),
      revealApiKey: async () => {
        throw new Error('vault-locked')
      }
    })
    expect(result).toEqual({ active: false, reason: 'key-unreadable' })
    expect(JSON.stringify(result)).not.toContain('vault-locked')
  })

  it('reports state-error when provider state cannot be read', async () => {
    const revealApiKey = vi.fn(async () => 'not-used')
    const result = await resolveDeepSeekActivation({
      getProviderState: async () => {
        throw new Error('store-not-ready')
      },
      revealApiKey
    })
    expect(result).toEqual({ active: false, reason: 'state-error' })
    expect(revealApiKey).not.toHaveBeenCalled()
    expect(JSON.stringify(result)).not.toContain('store-not-ready')
  })
})
