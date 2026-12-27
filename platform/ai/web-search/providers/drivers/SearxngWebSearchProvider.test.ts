import { describe, expect, it } from 'vitest'

import { createSearxngWebSearchProvider } from './SearxngWebSearchProvider'

describe('Searxng web search provider', () => {
  it('maps Searxng search results into the platform response shape', async () => {
    const driver = createSearxngWebSearchProvider()
    const fetch = async () =>
      Response.json({
        results: [
          {
            title: 'Searx Result',
            url: 'https://example.org/page',
            content: 'Searx snippet',
            score: 2
          }
        ]
      })

    await expect(
      driver.searchKeywords?.('open source search', {
        providerId: 'searxng',
        capability: 'searchKeywords',
        apiHost: 'http://localhost:8080',
        secrets: {},
        maxResults: 5,
        searchWithDate: false,
        fetch: fetch as typeof globalThis.fetch
      })
    ).resolves.toMatchObject({
      query: 'open source search',
      providerId: 'searxng',
      results: [
        {
          title: 'Searx Result',
          url: 'https://example.org/page',
          content: 'Searx snippet',
          sourceInput: 'open source search',
          score: 2
        }
      ]
    })
  })

  it('classifies 401/403/429 and malformed JSON', async () => {
    const driver = createSearxngWebSearchProvider()
    const config = (fetch: typeof globalThis.fetch) => ({
      providerId: 'searxng' as const,
      capability: 'searchKeywords' as const,
      apiHost: 'http://localhost:8080',
      secrets: {},
      maxResults: 5,
      searchWithDate: false,
      fetch
    })

    for (const status of [401, 403]) {
      await expect(
        driver.searchKeywords?.('docs', config((async () => new Response('', { status })) as typeof globalThis.fetch))
      ).rejects.toMatchObject({ code: 'provider_unauthorized', status })
    }
    await expect(
      driver.searchKeywords?.(
        'docs',
        config((async () => new Response('', { status: 429, headers: { 'Retry-After': '3' } })) as typeof globalThis.fetch)
      )
    ).rejects.toMatchObject({ code: 'provider_rate_limited', status: 429, retryAfterMs: 3_000 })
    await expect(
      driver.searchKeywords?.('docs', config((async () => new Response('not json', { status: 200 })) as typeof globalThis.fetch))
    ).rejects.toMatchObject({ code: 'provider_response_invalid' })
  })
})
