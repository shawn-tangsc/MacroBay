import { describe, expect, it, vi } from 'vitest'

import type { SquareHotTopicsCapture } from '../contracts/squareHotTopics'
import { createSquareHotTopicsStore } from './squareHotTopicsStore'
import { ensureHotTopicProofForBackfill, processPendingHotTopicProofs } from './squareHotTopicsProofRuntime'

const NOW = '2026-12-26T02:00:00.000Z'

function capture(slugs: readonly string[], capturedAt = '2026-12-25T12:00:00.000Z'): SquareHotTopicsCapture {
  return {
    capturedAt,
    sourcePage: 'https://www.binance.com/zh-CN/square/trends',
    items: slugs.map((slug, index) => ({
      rank: index + 1,
      topicTag: `#${slug}`,
      topicUrl: `https://www.binance.com/zh-CN/square/hashtag/${slug}`,
      discussingCount: 100 + index
    }))
  }
}

const HTML = `<!doctype html><html><head><meta property="og:site_name" content="CoinDesk"></head><body><article>
<p>Bitcoin exchange-traded funds took in $482 million on Friday, the strongest single-day inflow in three weeks, according to fund data.</p>
<p>Analysts said the inflow followed a rebound in spot prices and renewed demand from institutional investors.</p>
</article></body></html>`

function deps(nowRef: { now: string }) {
  const searchWeb = vi.fn(async () => ({
    results: [{ url: 'https://www.coindesk.com/markets/btc-etf/', title: 'Bitcoin ETF inflows return', content: 'Bitcoin exchange-traded funds took in $482 million on Friday, the strongest single-day inflow in three weeks.' }]
  }))
  const fetchPage = vi.fn(async () => ({ status: 200, html: HTML }))
  return {
    searchWeb,
    fetchPage,
    isWebSearchProviderReady: async () => true,
    now: () => nowRef.now,
    timeoutMs: 50
  }
}

const request = {
  slug: 'old-topic', topicTag: '#OldTopic', topicUrl: 'https://www.binance.com/zh-CN/square/hashtag/old-topic',
  rank: 2, discussingCount: 100, firstSeenAt: '2026-12-25T12:00:00.000Z'
}

describe('旧候选补证口 ensureHotTopicProof（#85 阶段三）', () => {
  it('无 proof 行时复用旧账本行元数据建 pending 并执行一次；proven 复用不再搜', async () => {
    const store = createSquareHotTopicsStore(':memory:')
    store.replaceCapture(capture(['OldTopic'], '2026-12-25T12:00:00.000Z'))
    store.insertNewTopics({
      capturedAt: '2026-12-25T12:00:00.000Z',
      items: [{ slug: 'old-topic', topicTag: '#OldTopic', topicUrl: request.topicUrl, rank: 1, discussingCount: 101 }]
    })
    const nowRef = { now: NOW }
    const d = deps(nowRef)
    const first = await ensureHotTopicProofForBackfill({ store, request, runId: 'run-1', ...d })
    expect(first.state).toBe('proven')
    if (first.state !== 'proven') return
    expect(first.proof.sourceName).toBe('CoinDesk')
    expect(first.proof.sourceUrl).toBe('https://www.coindesk.com/markets/btc-etf/')
    expect(d.searchWeb).toHaveBeenCalledTimes(1)
    expect(store.proofs.getProof('old-topic')).toMatchObject({
      state: 'proven', attempts: 1, marketInfo: true, rank: 1, backfillRunId: 'run-1', eligible: false
    })
    const second = await ensureHotTopicProofForBackfill({ store, request, runId: 'run-1', ...d })
    expect(second.state).toBe('proven')
    expect(d.searchWeb).toHaveBeenCalledTimes(1)
  })

  it('已有 proven（即使 eligible=false）直接复用；unproven/exhausted/filtered 直接返回不改写不搜索', async () => {
    for (const state of ['proven', 'unproven', 'exhausted', 'filtered'] as const) {
      const store = createSquareHotTopicsStore(':memory:')
      store.proofs.saveProof({
        slug: 'old-topic', topicTag: '#OldTopic', topicUrl: request.topicUrl, rank: 2, discussingCount: 100,
        firstSeenAt: request.firstSeenAt, marketInfo: true, state,
        attempts: state === 'unproven' || state === 'exhausted' ? 1 : 0, eligible: false, updatedAt: NOW,
        ...(state === 'proven' ? {
          sourceUrl: 'https://coindesk.com/x', sourceName: 'CoinDesk', evidence: 'Evidence.',
          evidenceKind: 'fetched-article' as const, proofFetchedAt: NOW, lastErrorCode: 'none' as const
        } : {})
      })
      const d = deps({ now: NOW })
      const result = await ensureHotTopicProofForBackfill({ store, request, ...d })
      expect(result.state, state).toBe(state)
      expect(d.searchWeb, state).not.toHaveBeenCalled()
    }
  })

  it('provider 未就绪返回 unavailable 且不增加 attempts、不网搜；读不到留给候选暂不撤', async () => {
    const store = createSquareHotTopicsStore(':memory:')
    const d = deps({ now: NOW })
    const result = await ensureHotTopicProofForBackfill({
      store, request, searchWeb: d.searchWeb, fetchPage: d.fetchPage,
      isWebSearchProviderReady: async () => false, now: d.now, timeoutMs: 50
    })
    expect(result).toMatchObject({ state: 'unavailable' })
    expect(d.searchWeb).not.toHaveBeenCalled()
    expect(store.proofs.getProof('old-topic')).toMatchObject({ state: 'unavailable', attempts: 0, lastErrorCode: 'provider-not-ready' })
  })

  it('unavailable 按 30 分钟退避，未到期不重复搜；第 3 次失败后 exhausted 终态', async () => {
    const store = createSquareHotTopicsStore(':memory:')
    const nowRef = { now: NOW }
    const searchWeb = vi.fn(async () => { throw new Error('search down') })
    const d = {
      searchWeb,
      isWebSearchProviderReady: async () => true,
      fetchPage: async () => ({ status: 200, html: HTML }),
      now: () => nowRef.now,
      timeoutMs: 50
    }
    const first = await ensureHotTopicProofForBackfill({ store, request, ...d })
    expect(first).toMatchObject({ state: 'unavailable' })
    expect(searchWeb).toHaveBeenCalledTimes(1)
    nowRef.now = '2026-12-26T02:10:00.000Z'
    const early = await ensureHotTopicProofForBackfill({ store, request, ...d })
    expect(early).toMatchObject({ state: 'unavailable' })
    expect(searchWeb).toHaveBeenCalledTimes(1)
    nowRef.now = '2026-12-26T02:35:00.000Z'
    const second = await ensureHotTopicProofForBackfill({ store, request, ...d })
    expect(second).toMatchObject({ state: 'unavailable' })
    expect(searchWeb).toHaveBeenCalledTimes(2)
    nowRef.now = '2026-12-26T03:10:00.000Z'
    const third = await ensureHotTopicProofForBackfill({ store, request, ...d })
    expect(third).toMatchObject({ state: 'exhausted' })
    expect(searchWeb).toHaveBeenCalledTimes(3)
    expect(store.proofs.getProof('old-topic')).toMatchObject({ state: 'exhausted', attempts: 3 })
  })

  it('已有 proof 的 market_info 未判（undefined）时不搜索，返回 unavailable', async () => {
    const store = createSquareHotTopicsStore(':memory:')
    store.replaceCapture(capture(['old-topic'], '2026-12-25T12:00:00.000Z'))
    store.proofs.seedPendingOnCapture([{
      slug: 'old-topic', topicTag: '#OldTopic', topicUrl: request.topicUrl, rank: 2, discussingCount: 100,
      firstSeenAt: request.firstSeenAt, capturedAt: NOW
    }])
    const d = deps({ now: NOW })
    const result = await ensureHotTopicProofForBackfill({ store, request, ...d })
    expect(result).toMatchObject({ state: 'unavailable', reason: 'market-info-undecided' })
    expect(d.searchWeb).not.toHaveBeenCalled()
    expect(store.proofs.getProof('old-topic')).toMatchObject({ state: 'pending', attempts: 0 })
  })

  it('并发幂等：热点 job 与旧候选补证抢同一 proof 行时只发一次 search/fetch、attempts 只增一次', async () => {
    const store = createSquareHotTopicsStore(':memory:')
    store.replaceCapture(capture(['old-topic'], '2026-12-25T12:00:00.000Z'))
    store.proofs.ensurePendingForBackfill({
      slug: 'old-topic', topicTag: '#OldTopic', topicUrl: request.topicUrl, rank: 2,
      discussingCount: 100, firstSeenAt: request.firstSeenAt, now: NOW, backfillRunId: 'legacy'
    })
    let resolveSearch: ((value: { providerId: string; results: Array<{ url: string; title: string; content: string }> }) => void) | undefined
    const searchWeb = vi.fn(() => new Promise<{ providerId: string; results: Array<{ url: string; title: string; content: string }> }>((resolve) => { resolveSearch = resolve }))
    const fetchPage = vi.fn(async () => ({ status: 200, html: HTML }))
    const d = {
      searchWeb,
      isWebSearchProviderReady: async () => true,
      fetchPage,
      now: () => NOW,
      timeoutMs: 50
    }
    const roundPromise = processPendingHotTopicProofs({ store, ...d })
    await vi.waitFor(() => { expect(searchWeb).toHaveBeenCalledTimes(1) })
    const ensured = await ensureHotTopicProofForBackfill({ store, request, ...d })
    expect(ensured).toMatchObject({ state: 'unavailable' })
    expect(searchWeb).toHaveBeenCalledTimes(1)
    expect(fetchPage).not.toHaveBeenCalled()
    resolveSearch!({
      providerId: 'tavily',
      results: [{
        url: 'https://www.coindesk.com/markets/btc-etf/', title: 'Bitcoin ETF inflows return',
        content: 'Bitcoin exchange-traded funds took in $482 million on Friday, the strongest single-day inflow in three weeks.'
      }]
    })
    const round = await roundPromise
    expect(round).toMatchObject({ attempted: 1, proven: 1, eligible: 1 })
    expect(searchWeb).toHaveBeenCalledTimes(1)
    expect(fetchPage).toHaveBeenCalledTimes(1)
    expect(store.proofs.getProof('old-topic')).toMatchObject({
      state: 'proven', attempts: 1, providerId: 'tavily', eligible: true
    })
  })
})
