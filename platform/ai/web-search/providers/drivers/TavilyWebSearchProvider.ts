import type { WebSearchProviderDriver } from '../WebSearchProviderDriver'
import { createWebSearchError, parseRetryAfterMs } from '../../runtime/webSearchErrors'

function createTavilyStatusError(response: Response) {
  const status = response.status
  if (status === 401) {
    return createWebSearchError('provider_unauthorized', `Tavily API key is invalid or expired (${status}).`, undefined, status)
  }
  if (status === 432) {
    return createWebSearchError('provider_quota_exhausted', `Tavily quota is exhausted (${status}).`, undefined, status)
  }
  if (status === 433) {
    return createWebSearchError('provider_balance_insufficient', `Tavily balance is insufficient (${status}).`, undefined, status)
  }
  if (status === 429 || status === 434) {
    const retryAfterMs = parseRetryAfterMs(response.headers.get('retry-after'))
    return createWebSearchError(
      'provider_rate_limited',
      `Tavily is rate limited (${status}).`,
      undefined,
      status,
      retryAfterMs === undefined ? undefined : { retryAfterMs }
    )
  }
  return createWebSearchError('provider_http_error', `Tavily request failed with ${status}.`, undefined, status)
}

export function createTavilyWebSearchProvider(): WebSearchProviderDriver {
  return {
    providerId: 'tavily',
    async searchKeywords(keyword, config, signal) {
      const apiKey = config.secrets.apiKeys?.find((value) => value.trim())
      if (!apiKey) {
        throw createWebSearchError('missing_api_key', 'Tavily API key is required.')
      }

      const response = await config.fetch(`${config.apiHost}/search`, {
        method: 'POST',
        signal,
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${apiKey}`
        },
        body: JSON.stringify({
          query: keyword,
          max_results: config.maxResults,
          include_answer: false,
          search_depth: 'basic'
        })
      })
      if (!response.ok) throw createTavilyStatusError(response)

      let json: {
        results?: Array<{
          title?: string
          url?: string
          content?: string
          score?: number
          published_date?: string
        }>
      }
      try {
        json = (await response.json()) as typeof json
      } catch (error) {
        throw createWebSearchError('provider_response_invalid', 'Tavily returned an invalid response.', error)
      }
      if (!Array.isArray(json.results)) {
        throw createWebSearchError('provider_response_invalid', 'Tavily returned an invalid response.')
      }

      return {
        query: keyword,
        providerId: 'tavily',
        capability: 'searchKeywords',
        inputs: [keyword],
        results: json.results.slice(0, config.maxResults).flatMap((result) => {
          if (!result.title || !result.url || !result.content) return []
          return [
            {
              title: result.title,
              url: result.url,
              content: result.content,
              sourceInput: keyword,
              score: result.score,
              publishedAt: result.published_date
            }
          ]
        })
      }
    }
  }
}
