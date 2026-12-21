import { describe, expect, it, vi } from 'vitest'

import { httpRequest, type HttpClientResponse } from '@platform/jobs/transport/httpClient'

import { validateIntelligenceCredential as validateIntelligenceCredentialBase } from '@capabilities/data-sources'
import { sourceCatalogReader as productSourceCatalogReader } from '@capabilities/data-sources/browser'
import { installMacroResearchDataSourcePorts } from '@capabilities/macro-research'

installMacroResearchDataSourcePorts()

// The application injects the platform's proxy-aware fetch at startup. Tests never reach the
// network, so a stub stands in for it — the point is that the module boundary stays real and no
// silent fallback to the global fetch can creep back in.
vi.mock('@platform/network/platformFetch', () => ({
  getPlatformFetch: () => (async () => new Response('', { status: 200 })) as unknown as typeof fetch
}))

vi.mock('@platform/jobs/transport/httpClient', async () => {
  const actual = await vi.importActual<typeof import('@platform/jobs/transport/httpClient')>('@platform/jobs/transport/httpClient')
  return {
    ...actual,
    httpRequest: vi.fn()
  }
})

const mockedHttpRequest = vi.mocked(httpRequest)

/** A complete transport answer: the probe only reads `status` and `bodyText`, but the type carries all four. */
function answer(status: number, bodyText: string): HttpClientResponse {
  return { status, bodyText, headers: {}, byteSize: bodyText.length }
}

describe('validateIntelligenceCredential', () => {
  it('rejects empty credentials', async () => {
    await expect(
      validateIntelligenceCredential({ sourceId: 'fred-rates-liquidity', apiKey: '   ' })
    ).resolves.toEqual({
      ok: false,
      message: 'Credential is required.'
    })
  })

  it('verifies fred-rates-liquidity with api_key on the canonical probe request', async () => {
    mockedHttpRequest.mockResolvedValueOnce(answer(200, '{}'))

    await expect(
      validateIntelligenceCredential({ sourceId: 'fred-rates-liquidity', apiKey: 'demo-key' })
    ).resolves.toEqual({
      ok: true,
      message: 'Credential verified with provider.'
    })

    expect(mockedHttpRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        url: expect.stringMatching(/api_key=demo-key/)
      }),
      expect.any(Object)
    )
    // 探针打的是配置里的第一条序列（现在短端在最前），只证明「这条请求能通」。
    expect(mockedHttpRequest.mock.calls[0]?.[0]?.url).toContain('series_id=DGS1MO')
  })

  it('verifies bea-economic-series with UserID on the probe request', async () => {
    mockedHttpRequest.mockResolvedValueOnce(answer(200, '{}'))

    await expect(
      validateIntelligenceCredential({ sourceId: 'bea-economic-series', apiKey: 'bea-user' })
    ).resolves.toEqual({
      ok: true,
      message: 'Credential verified with provider.'
    })

    expect(mockedHttpRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        url: expect.stringMatching(/UserID=bea-user/)
      }),
      expect.any(Object)
    )
  })

  it('returns provider rejection messages for failed checks', async () => {
    mockedHttpRequest.mockResolvedValueOnce(answer(403, 'forbidden'))

    await expect(
      validateIntelligenceCredential({ sourceId: 'github-releases', apiKey: 'bad-token' })
    ).resolves.toEqual({
      ok: false,
      message: 'Credential rejected by provider (HTTP 403).'
    })
  })
})

const validateIntelligenceCredential = (input: Parameters<typeof validateIntelligenceCredentialBase>[0]) =>
  validateIntelligenceCredentialBase(input, productSourceCatalogReader)
