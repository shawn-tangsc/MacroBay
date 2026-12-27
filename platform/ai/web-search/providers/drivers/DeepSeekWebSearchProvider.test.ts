import { describe, expect, it } from 'vitest'

import { createDeepSeekWebSearchProvider } from './DeepSeekWebSearchProvider'

function config(fetch: typeof globalThis.fetch, over: Partial<Parameters<NonNullable<ReturnType<typeof createDeepSeekWebSearchProvider>['searchKeywords']>>[1]> = {}) {
  return {
    providerId: 'deepseek' as const,
    capability: 'searchKeywords' as const,
    apiHost: 'https://api.deepseek.com',
    secrets: { apiKeys: ['deepseek-model-key'] },
    maxResults: 3,
    searchWithDate: false,
    fetch,
    ...over
  }
}

describe('DeepSeek web search provider', () => {
  it('sends the direct Search API request and maps snippet/summary/content results', async () => {
    const requests: Array<{ url: string; init?: RequestInit }> = []
    const fetch = (async (url: RequestInfo | URL, init?: RequestInit) => {
      requests.push({ url: String(url), init })
      return Response.json({
        results: [
          {
            title: 'DeepSeek One',
            url: 'https://example.com/ds-1',
            snippet: 'DeepSeek snippet',
            summary: 'ignored summary',
            date: '2026-12-03'
          },
          {
            title: 'DeepSeek Two',
            url: 'https://example.com/ds-2',
            summary: 'Summary fallback',
            content: 'ignored content',
            score: 0.7
          },
          { title: 'DeepSeek Three', url: 'https://example.com/ds-3', content: 'Content fallback' },
          { title: 'Missing content', url: 'https://example.com/ds-4' }
        ]
      })
    }) as typeof globalThis.fetch
    const driver = createDeepSeekWebSearchProvider()

    const result = await driver.searchKeywords?.('rates', config(fetch, { maxResults: 60 }))

    expect(result).toEqual({
      query: 'rates',
      providerId: 'deepseek',
      capability: 'searchKeywords',
      inputs: ['rates'],
      results: [
        {
          title: 'DeepSeek One',
          url: 'https://example.com/ds-1',
          content: 'DeepSeek snippet',
          sourceInput: 'rates',
          publishedAt: '2026-12-03'
        },
        {
          title: 'DeepSeek Two',
          url: 'https://example.com/ds-2',
          content: 'Summary fallback',
          sourceInput: 'rates',
          score: 0.7
        },
        {
          title: 'DeepSeek Three',
          url: 'https://example.com/ds-3',
          content: 'Content fallback',
          sourceInput: 'rates'
        }
      ]
    })
    expect(requests[0]?.url).toBe('https://api.deepseek.com/v1/tools/search')
    expect(requests[0]?.init?.method).toBe('POST')
    expect((requests[0]?.init?.headers as Record<string, string>).authorization).toBe('Bearer deepseek-model-key')
    expect((requests[0]?.init?.headers as Record<string, string>)['content-type']).toBe('application/json')
    expect(JSON.parse(String(requests[0]?.init?.body))).toEqual({
      type: 'text',
      query: 'rates',
      count: 50
    })
    expect(JSON.stringify(result)).not.toContain('deepseek-model-key')
  })

  it('treats an empty results array as success', async () => {
    const driver = createDeepSeekWebSearchProvider()
    const fetch = (async () => Response.json({ results: [] })) as typeof globalThis.fetch
    await expect(driver.searchKeywords?.('nothing', config(fetch))).resolves.toMatchObject({ results: [] })
  })

  it('maps 401/402/429/4xx/5xx responses', async () => {
    const driver = createDeepSeekWebSearchProvider()
    const response = (status: number, headers?: HeadersInit) => (async () =>
      new Response('upstream body', { status, headers })) as typeof globalThis.fetch

    await expect(driver.searchKeywords?.('docs', config(response(401)))).rejects.toMatchObject({
      code: 'provider_unauthorized', status: 401
    })
    await expect(driver.searchKeywords?.('docs', config(response(402)))).rejects.toMatchObject({
      code: 'provider_balance_insufficient', status: 402
    })
    await expect(driver.searchKeywords?.('docs', config(response(429, { 'Retry-After': '5' })))).rejects.toMatchObject({
      code: 'provider_rate_limited', status: 429, retryAfterMs: 5_000
    })
    await expect(driver.searchKeywords?.('docs', config(response(400)))).rejects.toMatchObject({
      code: 'provider_http_error', status: 400
    })
    await expect(driver.searchKeywords?.('docs', config(response(500)))).rejects.toMatchObject({
      code: 'provider_http_error', status: 500
    })
  })

  it('rejects non-JSON and non-array results as provider_response_invalid', async () => {
    const driver = createDeepSeekWebSearchProvider()
    const nonJson = (async () => new Response('not json', { status: 200 })) as typeof globalThis.fetch
    await expect(driver.searchKeywords?.('docs', config(nonJson))).rejects.toMatchObject({
      code: 'provider_response_invalid'
    })
    const notArray = (async () => Response.json({ results: {} })) as typeof globalThis.fetch
    await expect(driver.searchKeywords?.('docs', config(notArray))).rejects.toMatchObject({
      code: 'provider_response_invalid'
    })
  })

  it('fails closed without the injected model key', async () => {
    const driver = createDeepSeekWebSearchProvider()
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
})
