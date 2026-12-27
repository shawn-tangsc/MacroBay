import { describe, expect, it } from 'vitest'

import {
  createProviderHttpStatusError,
  createWebSearchError,
  parseRetryAfterMs
} from './webSearchErrors'

describe('web search error helpers', () => {
  it('keeps status, retryAfterMs and attempts on WebSearchError', () => {
    const error = createWebSearchError('provider_rate_limited', 'Provider is rate limited.', undefined, 429, {
      retryAfterMs: 1_500,
      attempts: [{ providerId: 'tavily', code: 'provider_rate_limited' }]
    })
    expect(error).toMatchObject({
      code: 'provider_rate_limited',
      status: 429,
      retryAfterMs: 1_500,
      attempts: [{ providerId: 'tavily', code: 'provider_rate_limited' }]
    })
  })

  it('parses Retry-After seconds and HTTP dates', () => {
    expect(parseRetryAfterMs('2')).toBe(2_000)
    expect(parseRetryAfterMs(' 0 ')).toBe(0)
    expect(parseRetryAfterMs('not-a-date')).toBeUndefined()
    expect(parseRetryAfterMs(undefined)).toBeUndefined()
    expect(parseRetryAfterMs(null)).toBeUndefined()
    expect(parseRetryAfterMs('Sun, 27 Dec 2026 10:00:10 GMT', Date.parse('2026-12-27T10:00:00.000Z'))).toBe(10_000)
    expect(parseRetryAfterMs('Sun, 27 Dec 2026 09:59:00 GMT', Date.parse('2026-12-27T10:00:00.000Z'))).toBe(0)
  })

  it('keeps the legacy 401/403 mapping for providers that use it', () => {
    expect(createProviderHttpStatusError('Jina', 401)).toMatchObject({ code: 'provider_unauthorized', status: 401 })
    expect(createProviderHttpStatusError('Jina', 403)).toMatchObject({ code: 'provider_unauthorized', status: 403 })
    expect(createProviderHttpStatusError('Jina', 500)).toMatchObject({ code: 'provider_http_error', status: 500 })
  })
})
