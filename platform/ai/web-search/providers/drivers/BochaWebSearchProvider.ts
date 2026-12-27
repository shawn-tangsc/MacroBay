import type { WebSearchProviderDriver } from '../WebSearchProviderDriver'
import { createWebSearchError, parseRetryAfterMs } from '../../runtime/webSearchErrors'

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0 ? value : undefined
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function createBochaStatusError(response: Response) {
  const status = response.status
  if (status === 401) {
    return createWebSearchError('provider_unauthorized', `Bocha API key is invalid or expired (${status}).`, undefined, status)
  }
  if (status === 403) {
    return createWebSearchError('provider_balance_insufficient', `Bocha balance is insufficient (${status}).`, undefined, status)
  }
  if (status === 429) {
    const retryAfterMs = parseRetryAfterMs(response.headers.get('retry-after'))
    return createWebSearchError(
      'provider_rate_limited',
      `Bocha is rate limited (${status}).`,
      undefined,
      status,
      retryAfterMs === undefined ? undefined : { retryAfterMs }
    )
  }
  return createWebSearchError('provider_http_error', `Bocha request failed with ${status}.`, undefined, status)
}

export function createBochaWebSearchProvider(): WebSearchProviderDriver {
  return {
    providerId: 'bocha',
    async searchKeywords(keyword, config, signal) {
      const apiKey = config.secrets.apiKeys?.find((value) => value.trim())
      if (!apiKey) {
        throw createWebSearchError('missing_api_key', 'Bocha API key is required.')
      }

      const response = await config.fetch(`${config.apiHost}/v1/web-search`, {
        method: 'POST',
        signal,
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${apiKey}`
        },
        body: JSON.stringify({
          query: keyword,
          summary: true,
          count: clamp(config.maxResults, 1, 50)
        })
      })
      if (!response.ok) throw createBochaStatusError(response)

      let payload: unknown
      try {
        payload = await response.json()
      } catch (error) {
        throw createWebSearchError('provider_response_invalid', 'Bocha returned an invalid response.', error)
      }
      if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) {
        throw createWebSearchError('provider_response_invalid', 'Bocha returned an invalid response.')
      }
      const root = payload as Record<string, unknown>
      if (root.code !== 200) {
        throw createWebSearchError('provider_response_invalid', 'Bocha returned an invalid response.')
      }
      const data = root.data
      if (data === null || typeof data !== 'object' || Array.isArray(data)) {
        throw createWebSearchError('provider_response_invalid', 'Bocha returned an invalid response.')
      }
      const webPages = (data as Record<string, unknown>).webPages
      if (webPages === null || typeof webPages !== 'object' || Array.isArray(webPages)) {
        throw createWebSearchError('provider_response_invalid', 'Bocha returned an invalid response.')
      }
      const values = (webPages as Record<string, unknown>).value
      if (!Array.isArray(values)) {
        throw createWebSearchError('provider_response_invalid', 'Bocha returned an invalid response.')
      }

      return {
        query: keyword,
        providerId: 'bocha',
        capability: 'searchKeywords',
        inputs: [keyword],
        results: values.slice(0, config.maxResults).flatMap((item) => {
          if (item === null || typeof item !== 'object' || Array.isArray(item)) return []
          const record = item as Record<string, unknown>
          const title = nonEmptyString(record.name)
          const url = nonEmptyString(record.url)
          const content = nonEmptyString(record.summary) ?? nonEmptyString(record.snippet)
          if (!title || !url || !content) return []
          const publishedAt = nonEmptyString(record.datePublished)
          return [{
            title,
            url,
            content,
            sourceInput: keyword,
            ...(publishedAt === undefined ? {} : { publishedAt })
          }]
        })
      }
    }
  }
}
