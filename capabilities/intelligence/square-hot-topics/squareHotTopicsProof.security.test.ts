import { describe, expect, it, vi } from 'vitest'

import type { HotTopicProofRecord } from '../contracts/hotTopicProof'
import {
  attemptHotTopicProof,
  createHotTopicProofFetchPage,
  HOT_TOPIC_PROOF_MAX_RESPONSE_BYTES,
  type HotTopicProofAttemptDeps
} from './squareHotTopicsProof'

const NOW = '2026-12-26T02:00:00.000Z'
const HTML = `<!doctype html><html><head><meta property="og:site_name" content="CoinDesk"></head><body><article>
<p>Bitcoin exchange-traded funds took in $482 million on Friday, the strongest single-day inflow in three weeks, according to fund data.</p>
<p>Analysts said the inflow followed a rebound in spot prices and renewed demand from institutional investors.</p>
</article></body></html>`

function baseRecord(): HotTopicProofRecord {
  return {
    slug: 'btc-etf', topicTag: '#BTC ETF', topicUrl: 'https://www.binance.com/en/square/hashtag/BTC',
    rank: 1, discussingCount: 12345, firstSeenAt: '2026-12-26T01:00:00.000Z',
    marketInfo: true, state: 'pending', attempts: 0, updatedAt: NOW
  }
}

function deps(overrides: Partial<HotTopicProofAttemptDeps> = {}): HotTopicProofAttemptDeps {
  const searchWeb = vi.fn(async (_request: Readonly<{ keywords: string[] }>) => ({
    providerId: 'tavily',
    results: [{ url: 'https://www.coindesk.com/markets/btc-etf/', title: 'Bitcoin ETF inflows return', content: 'Bitcoin exchange-traded funds took in $482 million on Friday, the strongest single-day inflow in three weeks.' }]
  }))
  const fetchPage = vi.fn(async (_url: string, _timeoutMs: number) => ({ status: 200, html: HTML }))
  return {
    now: () => NOW,
    searchWeb,
    isWebSearchProviderReady: async () => true,
    fetchPage,
    timeoutMs: 50,
    isEligible: () => true,
    ...overrides
  }
}

describe('热点证明安全与诊断（#85 复核修复）', () => {
  it('搜索摘要 content 仅为话题名（title 不同）不算合格摘要，抓取失败不判 proven', async () => {
    const result = await attemptHotTopicProof(baseRecord(), deps({
      searchWeb: async () => ({
        results: [{ url: 'https://example.com/a', title: 'A completely different headline', content: '#BTC ETF' }]
      }),
      fetchPage: async () => { throw new Error('network down') }
    }))
    expect(result.state).not.toBe('proven')
    expect(result).toMatchObject({ state: 'unavailable', lastErrorCode: 'fetch-error' })
  })

  it('私网/元数据/localhost/userinfo URL 即使带合格摘要也不被接受，也不调用 fetchPage', async () => {
    const unsafeUrls = [
      'http://127.0.0.1/article',
      'http://localhost/article',
      'http://10.0.0.8/article',
      'http://169.254.169.254/latest/meta-data',
      'https://user:secret@example.com/article'
    ]
    for (const url of unsafeUrls) {
      const fetchPage = vi.fn()
      const result = await attemptHotTopicProof(baseRecord(), deps({
        searchWeb: async () => ({
          results: [{ url, title: 'Bitcoin ETF inflows return', content: 'Bitcoin exchange-traded funds took in $482 million on Friday.' }]
        }),
        fetchPage
      }))
      expect(result.state, url).not.toBe('proven')
      expect(result.state, url).toBe('unproven')
      expect(fetchPage, url).not.toHaveBeenCalled()
    }
  })

  it('抓取返回 unsafe URL 错误（如重定向到内网）时不回退摘要、不判 proven', async () => {
    const unsafeError = Object.assign(new Error('blocked'), { name: 'UnsafeFetchError', code: 'blocked-address', unsafeUrl: true })
    const result = await attemptHotTopicProof(baseRecord(), deps({
      fetchPage: async () => { throw unsafeError }
    }))
    expect(result.state).not.toBe('proven')
    expect(result).toMatchObject({ state: 'unavailable', lastErrorCode: 'fetch-error' })
  })

  it('搜索响应带 providerId 时写入 proof 记录（诊断用）', async () => {
    const result = await attemptHotTopicProof(baseRecord(), deps())
    expect(result).toMatchObject({ state: 'proven', providerId: 'tavily' })
  })
})

describe('createHotTopicProofFetchPage：复用平台公开页安全抓取（SSRF/重定向/大小/类型）', () => {
  it('直接 unsafe URL 在发请求前拒绝；重定向到内网只发第一跳并拒绝', async () => {
    const fetchImpl = vi.fn(async () => new Response('<p>ok</p>', { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } }))
    const page = createHotTopicProofFetchPage(fetchImpl as unknown as typeof fetch)
    for (const url of ['http://localhost/x', 'http://127.0.0.1/x', 'http://169.254.169.254/latest', 'https://user:pass@example.com/x']) {
      await expect(page(url, 50), url).rejects.toBeDefined()
    }
    expect(fetchImpl).not.toHaveBeenCalled()

    const redirectFetch = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).includes('public.example')) {
        return new Response(null, { status: 302, headers: { location: 'http://169.254.169.254/latest/meta-data' } })
      }
      throw new Error('should not fetch private target')
    })
    const redirectPage = createHotTopicProofFetchPage(redirectFetch as unknown as typeof fetch, {
      lookup: async () => ['93.184.216.34']
    })
    await expect(redirectPage('https://public.example/start', 500)).rejects.toBeDefined()
    expect(redirectFetch).toHaveBeenCalledTimes(1)
  })

  it('公开页重定向逐跳跟随到公开目标；限制 content-type 与响应体大小', async () => {
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).includes('public.example/start')) {
        return new Response(null, { status: 302, headers: { location: 'https://public.example/final' } })
      }
      return new Response(HTML, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } })
    })
    const publicLookup = async () => ['93.184.216.34']
    const page = createHotTopicProofFetchPage(fetchImpl as unknown as typeof fetch, { lookup: publicLookup })
    const ok = await page('https://public.example/start', 500)
    expect(ok.status).toBe(200)
    expect(ok.html).toContain('$482 million')
    expect(fetchImpl).toHaveBeenCalledTimes(2)

    const wrongType = createHotTopicProofFetchPage(
      (async () => new Response('binary', { status: 200, headers: { 'content-type': 'application/octet-stream' } })) as unknown as typeof fetch,
      { lookup: publicLookup }
    )
    await expect(wrongType('https://public.example/a', 500)).rejects.toMatchObject({ code: 'not-text' })

    const tooLarge = createHotTopicProofFetchPage(
      (async () => new Response('x'.repeat(200), { status: 200, headers: { 'content-type': 'text/html' } })) as unknown as typeof fetch,
      { maxBytes: 64, lookup: publicLookup }
    )
    await expect(tooLarge('https://public.example/a', 500)).rejects.toMatchObject({ code: 'too-large' })
    expect(HOT_TOPIC_PROOF_MAX_RESPONSE_BYTES).toBe(512 * 1024)
  })
})
