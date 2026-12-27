import { describe, expect, it } from 'vitest'

import { createBochaWebSearchProvider } from './BochaWebSearchProvider'

function config(fetch: typeof globalThis.fetch, over: Partial<Parameters<NonNullable<ReturnType<typeof createBochaWebSearchProvider>['searchKeywords']>>[1]> = {}) {
  return {
    providerId: 'bocha' as const,
    capability: 'searchKeywords' as const,
    apiHost: 'https://api.bocha.cn',
    secrets: { apiKeys: ['bocha-key'] },
    maxResults: 3,
    searchWithDate: false,
    fetch,
    ...over
  }
}

describe('Bocha web search provider', () => {
  it('sends the web-search request and maps data.webPages.value', async () => {
    const requests: Array<{ url: string; init?: RequestInit }> = []
    const fetch = (async (url: RequestInfo | URL, init?: RequestInit) => {
      requests.push({ url: String(url), init })
      return Response.json({
        code: 200,
        data: {
          webPages: {
            value: [
              {
                name: 'Bocha One',
                url: 'https://example.com/bocha-1',
                summary: 'Bocha summary',
                snippet: 'Bocha snippet',
                datePublished: '2026-12-02',
                dateLastCrawled: '2026-12-20T00:00:00Z'
              },
              {
                name: 'Snippet fallback',
                url: 'https://example.com/bocha-2',
                summary: '',
                snippet: 'Snippet only'
              },
              { name: 'No content', url: 'https://example.com/bocha-3' }
            ]
          }
        }
      })
    }) as typeof globalThis.fetch
    const driver = createBochaWebSearchProvider()

    const result = await driver.searchKeywords?.('rates', config(fetch, { maxResults: 80 }))

    expect(result).toEqual({
      query: 'rates',
      providerId: 'bocha',
      capability: 'searchKeywords',
      inputs: ['rates'],
      results: [
        {
          title: 'Bocha One',
          url: 'https://example.com/bocha-1',
          content: 'Bocha summary',
          sourceInput: 'rates',
          publishedAt: '2026-12-02'
        },
        {
          title: 'Snippet fallback',
          url: 'https://example.com/bocha-2',
          content: 'Snippet only',
          sourceInput: 'rates'
        }
      ]
    })
    expect(requests[0]?.url).toBe('https://api.bocha.cn/v1/web-search')
    expect((requests[0]?.init?.headers as Record<string, string>).authorization).toBe('Bearer bocha-key')
    expect(JSON.parse(String(requests[0]?.init?.body))).toEqual({
      query: 'rates',
      summary: true,
      count: 50
    })
    expect(JSON.stringify(result)).not.toContain('dateLastCrawled')
    expect(JSON.stringify(result)).not.toContain('bocha-key')
  })

  it('treats an empty webPages.value as a successful empty result and rejects missing structure', async () => {
    const driver = createBochaWebSearchProvider()
    const empty = (async () => Response.json({ code: 200, data: { webPages: { value: [] } } })) as typeof globalThis.fetch
    await expect(driver.searchKeywords?.('nothing', config(empty))).resolves.toMatchObject({ results: [] })

    const missing = (async () => Response.json({ code: 200, data: {} })) as typeof globalThis.fetch
    await expect(driver.searchKeywords?.('docs', config(missing))).rejects.toMatchObject({
      code: 'provider_response_invalid'
    })
    const nonJson = (async () => new Response('not json', { status: 200 })) as typeof globalThis.fetch
    await expect(driver.searchKeywords?.('docs', config(nonJson))).rejects.toMatchObject({
      code: 'provider_response_invalid'
    })
    const wrongCode = (async () => Response.json({ code: 500, data: { webPages: { value: [] } } })) as typeof globalThis.fetch
    await expect(driver.searchKeywords?.('docs', config(wrongCode))).rejects.toMatchObject({
      code: 'provider_response_invalid'
    })
  })

  it('maps 401 unauthorized, 403 balance insufficient, 429 rate limited and other failures', async () => {
    const driver = createBochaWebSearchProvider()
    const response = (status: number, headers?: HeadersInit, body = 'upstream body') => (async () =>
      new Response(body, { status, headers })) as typeof globalThis.fetch

    await expect(driver.searchKeywords?.('docs', config(response(401)))).rejects.toMatchObject({
      code: 'provider_unauthorized', status: 401
    })
    await expect(
      driver.searchKeywords?.('docs', config(response(403, undefined, 'You do not have enough money')))
    ).rejects.toMatchObject({ code: 'provider_balance_insufficient', status: 403 })
    await expect(
      driver.searchKeywords?.('docs', config(response(429, { 'Retry-After': '6' })))
    ).rejects.toMatchObject({ code: 'provider_rate_limited', status: 429, retryAfterMs: 6_000 })
    await expect(driver.searchKeywords?.('docs', config(response(400)))).rejects.toMatchObject({
      code: 'provider_http_error', status: 400
    })
    await expect(driver.searchKeywords?.('docs', config(response(500)))).rejects.toMatchObject({
      code: 'provider_http_error', status: 500
    })
  })

  it('fails closed without an API key', async () => {
    const driver = createBochaWebSearchProvider()
    let called = false
    const fetch = (async () => {
      called = true
      return Response.json({ code: 200, data: { webPages: { value: [] } } })
    }) as typeof globalThis.fetch
    await expect(driver.searchKeywords?.('docs', config(fetch, { secrets: {} }))).rejects.toMatchObject({
      code: 'missing_api_key'
    })
    expect(called).toBe(false)
  })
})
