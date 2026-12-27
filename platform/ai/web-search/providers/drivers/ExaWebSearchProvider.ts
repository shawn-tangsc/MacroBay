import type { WebSearchProviderDriver } from '../WebSearchProviderDriver'
import { createWebSearchError, parseRetryAfterMs } from '../../runtime/webSearchErrors'

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0 ? value : undefined
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function exaErrorTag(payload: unknown): string | undefined {
  if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) return undefined
  const record = payload as Record<string, unknown>
  if (typeof record.tag === 'string') return record.tag
  const nested = record.error
  if (nested !== null && typeof nested === 'object' && !Array.isArray(nested)) {
    const tag = (nested as Record<string, unknown>).tag
    if (typeof tag === 'string') return tag
  }
  return undefined
}

function createExaStatusError(response: Response) {
  const status = response.status
  if (status === 401 || status === 403) {
    return createWebSearchError('provider_unauthorized', `Exa API key is invalid or expired (${status}).`, undefined, status)
  }
  if (status === 429) {
    const retryAfterMs = parseRetryAfterMs(response.headers.get('retry-after'))
    return createWebSearchError(
      'provider_rate_limited',
      `Exa is rate limited (${status}).`,
      undefined,
      status,
      retryAfterMs === undefined ? undefined : { retryAfterMs }
    )
  }
  return createWebSearchError('provider_http_error', `Exa request failed with ${status}.`, undefined, status)
}

export function createExaWebSearchProvider(): WebSearchProviderDriver {
  return {
    providerId: 'exa',
    async searchKeywords(keyword, config, signal) {
      const apiKey = config.secrets.apiKeys?.find((value) => value.trim())
      if (!apiKey) {
        throw createWebSearchError('missing_api_key', 'Exa API key is required.')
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
          type: 'lite',
          numResults: clamp(config.maxResults, 1, 100),
          contents: { text: { maxCharacters: 1_200 } }
        })
      })
      if (!response.ok) {
        if (response.status === 402) {
          let payload: unknown
          try {
            payload = await response.json()
          } catch {
            payload = undefined
          }
          const tag = exaErrorTag(payload)
          if (tag === 'API_KEY_BUDGET_EXCEEDED' || tag === 'TEAM_BUDGET_EXCEEDED') {
            throw createWebSearchError('provider_balance_insufficient', `Exa balance is insufficient (${response.status}).`, undefined, response.status)
          }
          throw createWebSearchError('provider_quota_exhausted', `Exa quota is exhausted (${response.status}).`, undefined, response.status)
        }
        throw createExaStatusError(response)
      }

      let payload: unknown
      try {
        payload = await response.json()
      } catch (error) {
        throw createWebSearchError('provider_response_invalid', 'Exa returned an invalid response.', error)
      }
      if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) {
        throw createWebSearchError('provider_response_invalid', 'Exa returned an invalid response.')
      }
      const results = (payload as { results?: unknown }).results
      if (!Array.isArray(results)) {
        throw createWebSearchError('provider_response_invalid', 'Exa returned an invalid response.')
      }

      return {
        query: keyword,
        providerId: 'exa',
        capability: 'searchKeywords',
        inputs: [keyword],
        results: results.slice(0, config.maxResults).flatMap((item) => {
          if (item === null || typeof item !== 'object' || Array.isArray(item)) return []
          const record = item as Record<string, unknown>
          const title = nonEmptyString(record.title)
          const url = nonEmptyString(record.url)
          const content = nonEmptyString(record.text)
          if (!title || !url || !content) return []
          const score = typeof record.score === 'number' && Number.isFinite(record.score) ? record.score : undefined
          const publishedAt = nonEmptyString(record.publishedDate)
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
