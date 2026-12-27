import type { WebSearchProviderDriver } from '../WebSearchProviderDriver'
import { createWebSearchError, parseRetryAfterMs } from '../../runtime/webSearchErrors'

function createSearxngStatusError(response: Response) {
  const status = response.status
  if (status === 401 || status === 403) {
    return createWebSearchError('provider_unauthorized', `Searxng API key is invalid or expired (${status}).`, undefined, status)
  }
  if (status === 429) {
    const retryAfterMs = parseRetryAfterMs(response.headers.get('retry-after'))
    return createWebSearchError(
      'provider_rate_limited',
      `Searxng is rate limited (${status}).`,
      undefined,
      status,
      retryAfterMs === undefined ? undefined : { retryAfterMs }
    )
  }
  return createWebSearchError('provider_http_error', `Searxng request failed with ${status}.`, undefined, status)
}

export function createSearxngWebSearchProvider(): WebSearchProviderDriver {
  return {
    providerId: 'searxng',
    async searchKeywords(keyword, config, signal) {
      const url = new URL('/search', `${config.apiHost}/`)
      url.searchParams.set('q', keyword)
      url.searchParams.set('format', 'json')
      if (config.engines?.length) {
        url.searchParams.set('engines', config.engines.join(','))
      }

      const headers: Record<string, string> = {}
      const password = config.secrets.basicAuthPassword?.trim()
      if (config.basicAuthUsername && password) {
        headers.authorization = `Basic ${Buffer.from(`${config.basicAuthUsername}:${password}`).toString('base64')}`
      }

      const response = await config.fetch(url, { signal, headers })
      if (!response.ok) throw createSearxngStatusError(response)

      let json: {
        results?: Array<{
          title?: string
          url?: string
          content?: string
          score?: number
        }>
      }
      try {
        json = (await response.json()) as typeof json
      } catch (error) {
        throw createWebSearchError('provider_response_invalid', 'Searxng returned an invalid response.', error)
      }
      if (!Array.isArray(json.results)) {
        throw createWebSearchError('provider_response_invalid', 'Searxng returned an invalid response.')
      }

      return {
        query: keyword,
        providerId: 'searxng',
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
              score: result.score
            }
          ]
        })
      }
    }
  }
}
