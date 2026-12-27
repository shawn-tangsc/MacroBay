import { describe, expect, it } from 'vitest'

import { createExaWebSearchProvider } from './ExaWebSearchProvider'

function config(fetch: typeof globalThis.fetch, over: Partial<Parameters<NonNullable<ReturnType<typeof createExaWebSearchProvider>['searchKeywords']>>[1]> = {}) {
  return {
    providerId: 'exa' as const,
    capability: 'searchKeywords' as const,
    apiHost: 'https://api.exa.ai',
    secrets: { apiKeys: ['exa-key'] },
    maxResults: 3,
    searchWithDate: false,
    fetch,
    ...over
  }
}

describe('Exa web search provider', () => {
  it('sends the lite search request and maps results', async () => {
    const requests: Array<{ url: string; init?: RequestInit }> = []
    const fetch = (async (url: RequestInfo | URL, init?: RequestInit) => {
      requests.push({ url: String(url), init })
      return Response.json({
        results: [
          {
            title: 'Exa One',
            url: 'https://example.com/exa-1',
            text: 'Exa snippet',
            publishedDate: '2026-12-01T00:00:00.000Z',
            score: 0.8
          },
          { title: 'Missing text', url: 'https://example.com/exa-2' },
          { title: 'Missing url', text: 'ignored' }
        ]
      })
    }) as typeof globalThis.fetch
    const driver = createExaWebSearchProvider()

    const result = await driver.searchKeywords?.('latest rates', config(fetch, { maxResults: 120 }))

    expect(result).toEqual({
      query: 'latest rates',
      providerId: 'exa',
      capability: 'searchKeywords',
      inputs: ['latest rates'],
      results: [
        {
          title: 'Exa One',
          url: 'https://example.com/exa-1',
          content: 'Exa snippet',
          sourceInput: 'latest rates',
          publishedAt: '2026-12-01T00:00:00.000Z',
          score: 0.8
        }
      ]
    })
    expect(requests[0]?.url).toBe('https://api.exa.ai/search')
    expect(requests[0]?.init?.method).toBe('POST')
    expect((requests[0]?.init?.headers as Record<string, string>).authorization).toBe('Bearer exa-key')
    expect(JSON.parse(String(requests[0]?.init?.body))).toEqual({
      query: 'latest rates',
      type: 'lite',
      numResults: 100,
      contents: { text: { maxCharacters: 1200 } }
    })
    expect(JSON.stringify(result)).not.toContain('exa-key')
  })

  it('accepts an empty results array as success', async () => {
    const driver = createExaWebSearchProvider()
    const fetch = (async () => Response.json({ results: [] })) as typeof globalThis.fetch
    await expect(driver.searchKeywords?.('nothing', config(fetch))).resolves.toMatchObject({ results: [] })
  })

  it('fails closed without an API key', async () => {
    const driver = createExaWebSearchProvider()
    let called = false
    const fetch = (async () => {
      called = true
      return Response.json({ results: [] })
    }) as typeof globalThis.fetch
    await expect(driver.searchKeywords?.('docs', config(fetch, { secrets: {} }))).rejects.toMatchObject({
      code: 'missing_api_key'
    })
    expect(called).toBe(false)
  })

  it('maps 401/403/429/5xx and 4xx responses', async () => {
    const driver = createExaWebSearchProvider()
    const response = (status: number, headers?: HeadersInit) => (async () =>
      new Response('upstream body', { status, headers })) as typeof globalThis.fetch

    await expect(driver.searchKeywords?.('docs', config(response(401)))).rejects.toMatchObject({
      code: 'provider_unauthorized', status: 401
    })
    await expect(driver.searchKeywords?.('docs', config(response(403)))).rejects.toMatchObject({
      code: 'provider_unauthorized', status: 403
    })
    await expect(driver.searchKeywords?.('docs', config(response(429, { 'Retry-After': '4' })))).rejects.toMatchObject({
      code: 'provider_rate_limited', status: 429, retryAfterMs: 4_000
    })
    await expect(driver.searchKeywords?.('docs', config(response(503)))).rejects.toMatchObject({
      code: 'provider_http_error', status: 503
    })
    await expect(driver.searchKeywords?.('docs', config(response(400)))).rejects.toMatchObject({
      code: 'provider_http_error', status: 400
    })
  })

  it('splits 402 by error tag and defaults unknown 402 to quota exhaustion', async () => {
    const driver = createExaWebSearchProvider()
    const body = (payload: unknown) => (async () => Response.json(payload, { status: 402 })) as typeof globalThis.fetch

    await expect(driver.searchKeywords?.('docs', config(body({ tag: 'NO_MORE_CREDITS' })))).rejects.toMatchObject({
      code: 'provider_quota_exhausted', status: 402
    })
    await expect(driver.searchKeywords?.('docs', config(body({ error: { tag: 'API_KEY_BUDGET_EXCEEDED' } })))).rejects.toMatchObject({
      code: 'provider_balance_insufficient', status: 402
    })
    await expect(driver.searchKeywords?.('docs', config(body({ tag: 'TEAM_BUDGET_EXCEEDED' })))).rejects.toMatchObject({
      code: 'provider_balance_insufficient', status: 402
    })
    await expect(driver.searchKeywords?.('docs', config(body({ message: 'payment required' })))).rejects.toMatchObject({
      code: 'provider_quota_exhausted', status: 402
    })
    const nonJson = (async () => new Response('not json', { status: 402 })) as typeof globalThis.fetch
    await expect(driver.searchKeywords?.('docs', config(nonJson))).rejects.toMatchObject({
      code: 'provider_quota_exhausted', status: 402
    })
  })

  it('rejects malformed successful responses as provider_response_invalid', async () => {
    const driver = createExaWebSearchProvider()
    const nonJson = (async () => new Response('not json', { status: 200 })) as typeof globalThis.fetch
    await expect(driver.searchKeywords?.('docs', config(nonJson))).rejects.toMatchObject({
      code: 'provider_response_invalid'
    })
    const notArray = (async () => Response.json({ results: {} })) as typeof globalThis.fetch
    await expect(driver.searchKeywords?.('docs', config(notArray))).rejects.toMatchObject({
      code: 'provider_response_invalid'
    })
  })
})
