import { describe, expect, it, vi } from 'vitest'

import type { HotTopicProofRecord } from '../contracts/hotTopicProof'
import {
  HOT_TOPIC_PROOF_MAX_ATTEMPTS,
  HOT_TOPIC_PROOF_RETRY_DELAY_MS,
  attemptHotTopicProof,
  siteNameFromHtml
} from './squareHotTopicsProof'

const NOW = '2026-12-26T02:00:00.000Z'

const baseRecord = (overrides: Partial<HotTopicProofRecord> = {}): HotTopicProofRecord => ({
  slug: 'btc-etf', topicTag: '#BTC ETF', topicUrl: 'https://www.binance.com/en/square/hashtag/BTC',
  rank: 1, discussingCount: 12345, firstSeenAt: '2026-12-26T01:00:00.000Z',
  marketInfo: true, state: 'pending', attempts: 0, updatedAt: NOW, ...overrides
})

const LONG_HTML = `<!doctype html><html><head>
<meta property="og:site_name" content="CoinDesk">
<title>Bitcoin ETF inflows return</title></head><body><article>
<p>Bitcoin exchange-traded funds took in $482 million on Friday, the strongest single-day inflow in three weeks, according to fund data.</p>
<p>Analysts said the inflow followed a rebound in spot prices and renewed demand from institutional investors.</p>
</article></body></html>`

function deps(overrides: Readonly<Record<string, unknown>> = {}) {
  const searchWeb = vi.fn(async () => ({
    results: [{ url: 'https://www.coindesk.com/markets/2026/12/26/btc-etf/', title: 'Bitcoin ETF inflows return', content: 'Bitcoin exchange-traded funds took in $482 million on Friday, the strongest single-day inflow in three weeks.' }]
  }))
  const fetchPage = vi.fn(async () => ({ status: 200, html: LONG_HTML }))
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

describe('热点数据证明算法（#85）', () => {
  it('provider 未接/未就绪：unavailable，不搜索、不增加 attempts', async () => {
    const searchWeb = vi.fn(async () => ({ results: [] }))
    const unwired = await attemptHotTopicProof(baseRecord(), deps({ searchWeb: undefined }) as never)
    expect(unwired).toMatchObject({ state: 'unavailable', attempts: 0, lastErrorCode: 'provider-unwired' })
    expect(searchWeb).not.toHaveBeenCalled()
    const notReady = await attemptHotTopicProof(baseRecord(), deps({ isWebSearchProviderReady: async () => false }) as never)
    expect(notReady).toMatchObject({ state: 'unavailable', attempts: 0, lastErrorCode: 'provider-not-ready' })
    const missingReadyCheck = await attemptHotTopicProof(baseRecord(), deps({ isWebSearchProviderReady: undefined }) as never)
    expect(missingReadyCheck).toMatchObject({ state: 'unavailable', attempts: 0, lastErrorCode: 'provider-unwired' })
    expect(searchWeb).not.toHaveBeenCalled()
  })

  it('搜索成功且抓到正文页：proven fetched-article（og:site_name 作来源名、原文逐字节选），isEligible 决定 eligible', async () => {
    const d = deps()
    const result = await attemptHotTopicProof(baseRecord(), d as never)
    expect(d.searchWeb).toHaveBeenCalledTimes(1)
    expect(d.searchWeb).toHaveBeenCalledWith({ keywords: ['#BTC ETF'] })
    expect(d.fetchPage).toHaveBeenCalledWith('https://www.coindesk.com/markets/2026/12/26/btc-etf/', 50)
    expect(result).toMatchObject({
      state: 'proven', attempts: 1, lastErrorCode: 'none', eligible: true,
      sourceUrl: 'https://www.coindesk.com/markets/2026/12/26/btc-etf/',
      sourceName: 'CoinDesk', evidenceKind: 'fetched-article', proofFetchedAt: NOW, query: '#BTC ETF'
    })
    expect(result.evidence).toContain('$482 million')
    expect(result.evidence).toContain('institutional investors')
    const ineligible = await attemptHotTopicProof(baseRecord(), deps({ isEligible: () => false }) as never)
    expect(ineligible).toMatchObject({ state: 'proven', eligible: false })
  })

  it('抓取失败但有合格搜索摘要 → 回退 search-snippet（来源名 hostname、摘要压一行）；抓取成功但无可读正文且无摘要 → unproven', async () => {
    const fallback = await attemptHotTopicProof(baseRecord(), deps({
      fetchPage: async () => { throw new Error('ECONNRESET') }
    }) as never)
    expect(fallback).toMatchObject({
      state: 'proven', attempts: 1, lastErrorCode: 'none', eligible: true,
      sourceUrl: 'https://www.coindesk.com/markets/2026/12/26/btc-etf/',
      sourceName: 'coindesk.com', evidenceKind: 'search-snippet'
    })
    expect(fallback.evidence).not.toContain('\n')
    expect(fallback.evidence).toBe('Bitcoin exchange-traded funds took in $482 million on Friday, the strongest single-day inflow in three weeks.')

    const httpFailure = await attemptHotTopicProof(baseRecord(), deps({
      fetchPage: async () => ({ status: 403, html: '<p>denied</p>' })
    }) as never)
    expect(httpFailure).toMatchObject({ state: 'proven', evidenceKind: 'search-snippet' })

    const noBodyHtml = '<html><body><p>short</p></body></html>'
    const noUsable = await attemptHotTopicProof(baseRecord(), deps({
      searchWeb: async () => ({
        results: [{ url: 'https://example.com/a', title: 'A title that is long enough', content: '' }]
      }),
      fetchPage: async () => ({ status: 200, html: noBodyHtml })
    }) as never)
    expect(noUsable).toMatchObject({ state: 'unproven', attempts: 1 })
  })

  it('搜索 0 条 / 只有 topicUrl / 非 http(s) → unproven，attempts=1 终态；不抓取', async () => {
    for (const results of [
      [],
      [{ url: 'https://www.binance.com/en/square/hashtag/BTC', title: '#BTC ETF', content: 'same page' }],
      [{ url: 'not-a-url', title: 'x', content: 'y' }]
    ]) {
      const fetchPage = vi.fn()
      const result = await attemptHotTopicProof(baseRecord(), deps({
        searchWeb: async () => ({ results }),
        fetchPage
      }) as never)
      expect(result, JSON.stringify(results)).toMatchObject({ state: 'unproven', attempts: 1 })
      expect(fetchPage, JSON.stringify(results)).not.toHaveBeenCalled()
    }
  })

  it('content 与 title 相同不算合格摘要，仍可抓原文；抓取失败且无合格摘要 → unavailable fetch-error（可重试）', async () => {
    const result = await attemptHotTopicProof(baseRecord(), deps({
      searchWeb: async () => ({
        results: [{ url: 'https://example.com/article', title: 'Hot topic title', content: 'Hot topic title' }]
      }),
      fetchPage: async () => { throw new Error('network down') }
    }) as never)
    expect(result).toMatchObject({ state: 'unavailable', attempts: 1, lastErrorCode: 'fetch-error' })
    expect(result.nextAttemptAt).toBe(new Date(Date.parse(NOW) + HOT_TOPIC_PROOF_RETRY_DELAY_MS).toISOString())
    const noBody = await attemptHotTopicProof(baseRecord(), deps({
      searchWeb: async () => ({
        results: [{ url: 'https://example.com/article', title: 'Hot topic title', content: 'Hot topic title' }]
      }),
      fetchPage: async () => ({ status: 200, html: '<p>short</p>' })
    }) as never)
    expect(noBody).toMatchObject({ state: 'unproven', attempts: 1 })
  })

  it('搜索错误/超时、抓取超时/HTTP失败错误码；3 次尝试封顶 exhausted，attempts 递增', async () => {
    const searchError = await attemptHotTopicProof(baseRecord(), deps({
      searchWeb: async () => { throw new Error('provider exploded') }
    }) as never)
    expect(searchError).toMatchObject({ state: 'unavailable', attempts: 1, lastErrorCode: 'search-error' })

    const timeoutErr = Object.assign(new Error('timed out'), { name: 'TimeoutError' })
    const searchTimeout = await attemptHotTopicProof(baseRecord(), deps({
      searchWeb: async () => { throw timeoutErr }
    }) as never)
    expect(searchTimeout).toMatchObject({ state: 'unavailable', attempts: 1, lastErrorCode: 'search-timeout' })

    const fetchTimeout = await attemptHotTopicProof(baseRecord(), deps({
      searchWeb: async () => ({ results: [{ url: 'https://example.com/x', title: 'X title', content: '' }] }),
      fetchPage: async () => { throw Object.assign(new Error('aborted'), { name: 'AbortError' }) }
    }) as never)
    expect(fetchTimeout).toMatchObject({ state: 'unavailable', attempts: 1, lastErrorCode: 'fetch-timeout' })

    const fetchHttp = await attemptHotTopicProof(baseRecord(), deps({
      searchWeb: async () => ({ results: [{ url: 'https://example.com/x', title: 'X title', content: '' }] }),
      fetchPage: async () => ({ status: 500, html: '' })
    }) as never)
    expect(fetchHttp).toMatchObject({ state: 'unavailable', attempts: 1, lastErrorCode: 'fetch-http-error' })

    const third = await attemptHotTopicProof(baseRecord({ state: 'unavailable', attempts: HOT_TOPIC_PROOF_MAX_ATTEMPTS - 1 }), deps({
      searchWeb: async () => { throw new Error('down') }
    }) as never)
    expect(third).toMatchObject({ state: 'exhausted', attempts: HOT_TOPIC_PROOF_MAX_ATTEMPTS, lastErrorCode: 'search-error' })
    expect(third.nextAttemptAt).toBeUndefined()
  })

  it('每话题每次最多 1 次搜索 + 2 次抓取；优先正文，第一候选失败转下一个；site_name 提取容错', async () => {
    const fetchPage = vi.fn(async (url: string) => url.includes('first')
      ? { status: 500, html: '' }
      : { status: 200, html: LONG_HTML })
    const searchWeb = vi.fn(async () => ({
      results: [
        { url: 'https://example.com/first', title: 'First report title', content: 'First snippet with a concrete figure of $1 million.' },
        { url: 'https://example.com/second', title: 'Second report title', content: 'Second snippet with another concrete figure.' },
        { url: 'https://example.com/third', title: 'Third report title', content: 'Third snippet should never be fetched.' }
      ]
    }))
    const result = await attemptHotTopicProof(baseRecord(), deps({ searchWeb, fetchPage }) as never)
    expect(searchWeb).toHaveBeenCalledTimes(1)
    expect(fetchPage).toHaveBeenCalledTimes(2)
    expect(fetchPage.mock.calls.map(call => call[0])).toEqual(['https://example.com/first', 'https://example.com/second'])
    expect(result).toMatchObject({ state: 'proven', sourceUrl: 'https://example.com/second', evidenceKind: 'fetched-article' })

    expect(siteNameFromHtml('<meta content="Reuters" property="og:site_name">')).toBe('Reuters')
    expect(siteNameFromHtml('<meta name="application-name" content="Bloomberg">')).toBe('Bloomberg')
    expect(siteNameFromHtml('<html><title>x</title></html>')).toBeUndefined()
  })
})
