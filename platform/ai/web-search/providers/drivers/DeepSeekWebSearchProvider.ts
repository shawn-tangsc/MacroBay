import type { WebSearchProviderDriver } from '../WebSearchProviderDriver'
import { createWebSearchError, parseRetryAfterMs } from '../../runtime/webSearchErrors'

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0 ? value : undefined
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function createDeepSeekStatusError(response: Response) {
  const status = response.status
  if (status === 401) {
    return createWebSearchError('provider_unauthorized', `DeepSeek API key is invalid or expired (${status}).`, undefined, status)
  }
  if (status === 402) {
    return createWebSearchError('provider_balance_insufficient', `DeepSeek balance is insufficient (${status}).`, undefined, status)
  }
  if (status === 429) {
    const retryAfterMs = parseRetryAfterMs(response.headers.get('retry-after'))
    return createWebSearchError(
      'provider_rate_limited',
      `DeepSeek is rate limited (${status}).`,
      undefined,
      status,
      retryAfterMs === undefined ? undefined : { retryAfterMs }
    )
  }
  return createWebSearchError('provider_http_error', `DeepSeek request failed with ${status}.`, undefined, status)
}

export function createDeepSeekWebSearchProvider(): WebSearchProviderDriver {
  return {
    providerId: 'deepseek',
    async searchKeywords(keyword, config, signal) {
      const apiKey = config.secrets.apiKeys?.find((value) => value.trim())
      if (!apiKey) {
        throw createWebSearchError('missing_api_key', 'DeepSeek API key is required.')
      }

      const response = await config.fetch(`${config.apiHost}/v1/tools/search`, {
        method: 'POST',
        signal,
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${apiKey}`
        },
        body: JSON.stringify({
          type: 'text',
          query: keyword,
          count: clamp(config.maxResults, 1, 50)
        })
      })
      if (!response.ok) throw createDeepSeekStatusError(response)

      let payload: unknown
      try {
        payload = await response.json()
      } catch (error) {
        throw createWebSearchError('provider_response_invalid', 'DeepSeek returned an invalid response.', error)
      }
      if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) {
        throw createWebSearchError('provider_response_invalid', 'DeepSeek returned an invalid response.')
      }
      const results = (payload as { results?: unknown }).results
      if (!Array.isArray(results)) {
        throw createWebSearchError('provider_response_invalid', 'DeepSeek returned an invalid response.')
      }

      return {
        query: keyword,
        providerId: 'deepseek',
        capability: 'searchKeywords',
        inputs: [keyword],
        results: results.slice(0, config.maxResults).flatMap((item) => {
          if (item === null || typeof item !== 'object' || Array.isArray(item)) return []
          const record = item as Record<string, unknown>
          const title = nonEmptyString(record.title)
          const url = nonEmptyString(record.url)
          const content = nonEmptyString(record.snippet)
            ?? nonEmptyString(record.summary)
            ?? nonEmptyString(record.content)
          if (!title || !url || !content) return []
          const score = typeof record.score === 'number' && Number.isFinite(record.score) ? record.score : undefined
          const publishedAt = nonEmptyString(record.date)
          return [{
            title,
            url,
            content,
            sourceInput: keyword,
            ...(score === undefined ? {} : { score }),
            ...(publishedAt === undefined ? {} : { publishedAt })
          }]
        })
      }
    }
  }
}
