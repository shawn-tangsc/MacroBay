import { describe, expect, it, vi } from 'vitest'

import { CREDENTIAL_PROBE_MAX_BODY_BYTES, createCredentialedProviderProbes } from './credentialedProviderProbes'
import { narwhalSourcePolicy } from './narwhalSourcePolicy'
import { zeroXRouterSourcePolicy } from './zeroXRouterSourcePolicy'

describe('credentialedProviderProbes (data-sources) injection seam', () => {
  it('keeps 0xRouter and Narwhal internal and registers injected providers in order with fetch + body budget', async () => {
    const seen: Array<{ apiKey: string; hasFetch: boolean; maxBodyBytes: number }> = []
    const platformFetch = (async () => new Response('{}')) as typeof fetch
    const probes = createCredentialedProviderProbes({
      platformFetch,
      providers: [
        {
          sourceId: 'injected-a',
          isValidCredentialShape: (draft) => draft.trim().length > 0,
          probe: async (apiKey, deps) => {
            seen.push({ apiKey, hasFetch: deps.platformFetch === platformFetch, maxBodyBytes: deps.maxBodyBytes })
            return { state: 'succeeded' }
          }
        }
      ]
    })
    expect([...probes.keys()]).toEqual([
      zeroXRouterSourcePolicy.sourceId,
      'injected-a',
      narwhalSourcePolicy.sourceId
    ])
    const injected = probes.get('injected-a')!
    expect(injected.isValidCredentialShape(' key ')).toBe(true)
    expect(injected.isValidCredentialShape('   ')).toBe(false)
    await expect(injected.probe('secret-key')).resolves.toEqual({ state: 'succeeded' })
    expect(seen).toEqual([{ apiKey: 'secret-key', hasFetch: true, maxBodyBytes: CREDENTIAL_PROBE_MAX_BODY_BYTES }])
  })

  it('without a governance queue 0xRouter still refuses before spending a request', async () => {
    const probes = createCredentialedProviderProbes({})
    await expect(probes.get(zeroXRouterSourcePolicy.sourceId)!.probe('key'))
      .resolves.toEqual({ state: 'failed', failureCode: 'response-unavailable' })
  })

  it('rejects malformed Narwhal keys before calling fetch', async () => {
    const fetchSpy = vi.fn()
    const probes = createCredentialedProviderProbes({ platformFetch: fetchSpy as unknown as typeof fetch })
    const narwhal = probes.get(narwhalSourcePolicy.sourceId)!
    expect(narwhal.isValidCredentialShape('')).toBe(false)
    expect(fetchSpy).not.toHaveBeenCalled()
  })
})
