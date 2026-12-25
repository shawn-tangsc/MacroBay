import { describe, expect, it, vi } from 'vitest'

import type { SquareHotTopicsCapture } from '../contracts/squareHotTopics'
import { createSquareHotTopicsStore } from './squareHotTopicsStore'
import {
  processPendingHotTopicProofs,
  seedNewTopicProofsOnCapture
} from './squareHotTopicsProofRuntime'

const NOW = '2026-12-26T02:00:00.000Z'

const capture = (slugs: readonly string[], capturedAt = '2026-12-26T01:30:00.000Z'): SquareHotTopicsCapture => ({
  capturedAt,
  sourcePage: 'https://www.binance.com/zh-CN/square/trends',
  items: slugs.map((slug, index) => ({
    rank: index + 1,
    topicTag: `#${slug}`,
    topicUrl: `https://www.binance.com/zh-CN/square/hashtag/${slug}`,
    discussingCount: 1000 + index
  }))
})

const HTML = `<!doctype html><html><head><meta property="og:site_name" content="CoinDesk"></head><body><article>
<p>Bitcoin exchange-traded funds took in $482 million on Friday, the strongest single-day inflow in three weeks, according to fund data.</p>
<p>Analysts said the inflow followed a rebound in spot prices and renewed demand from institutional investors.</p>
</article></body></html>`

function proofDeps() {
  const searchWeb = vi.fn(async () => ({
    results: [{ url: 'https://www.coindesk.com/markets/btc-etf/', title: 'Bitcoin ETF inflows return', content: 'Bitcoin exchange-traded funds took in $482 million on Friday, the strongest single-day inflow in three weeks.' }]
  }))
  const fetchPage = vi.fn(async () => ({ status: 200, html: HTML }))
  return {
    searchWeb,
    isWebSearchProviderReady: async () => true,
    fetchPage,
    now: () => NOW,
    timeoutMs: 50
  }
}

function setup(slugs = ['Alpha']) {
  const store = createSquareHotTopicsStore(':memory:')
  store.replaceCapture(capture(slugs))
  const seeded = seedNewTopicProofsOnCapture({ store, capturedAt: '2026-12-26T01:30:00.000Z' })
  return { store, seeded }
}

describe('新上榜热点证明接线（#85 阶段二）', () => {
  it('采集只 seed proof pending、不写 square_hot_topic_new；market_info=true + proven eligible → 才写账本且带 proof', async () => {
    const { store, seeded } = setup(['Alpha', 'Tutorial'])
    expect(seeded).toBe(2)
    expect(store.listNewTopics()).toEqual([])
    expect(store.proofs.getProof('Alpha')).toMatchObject({ state: 'pending' })
    expect(store.proofs.getProof('Alpha')?.marketInfo).toBeUndefined()

    store.applyTopicClassification({ slug: 'Alpha', classification: { marketInfo: true, importance: 4 }, interpretedState: 'pending' })
    store.applyTopicClassification({ slug: 'Tutorial', classification: { marketInfo: false }, interpretedState: 'none' })
    const d = proofDeps()
    const result = await processPendingHotTopicProofs({ store, ...d })
    expect(result).toMatchObject({ attempted: 1, proven: 1, eligible: 1 })
    expect(d.searchWeb).toHaveBeenCalledTimes(1)
    expect(store.proofs.getProof('Tutorial')).toMatchObject({ state: 'filtered', marketInfo: false })
    expect(store.proofs.getProof('Alpha')).toMatchObject({
      state: 'proven', attempts: 1, eligible: true, lastErrorCode: 'none', sourceName: 'CoinDesk',
      sourceUrl: 'https://www.coindesk.com/markets/btc-etf/', evidenceKind: 'fetched-article'
    })
    const ledger = store.listNewTopics()
    expect(ledger.map(row => row.slug)).toEqual(['Alpha'])
    expect(ledger[0]).toMatchObject({
      marketInfo: true, rank: 1, discussingCount: 1000, firstCapturedAt: '2026-12-26T01:30:00.000Z',
      proof: {
        sourceName: 'CoinDesk', sourceUrl: 'https://www.coindesk.com/markets/btc-etf/',
        evidenceKind: 'fetched-article', fetchedAt: NOW
      }
    })
    expect(ledger[0]?.proof?.evidence).toContain('$482 million')
  })

  it('market_info=false 不搜索不落账本；掉榜/超24h proven 但 eligible=0 不写账本不入候选', async () => {
    const { store } = setup(['Tutorial'])
    store.applyTopicClassification({ slug: 'Tutorial', classification: { marketInfo: false }, interpretedState: 'none' })
    const d = proofDeps()
    const none = await processPendingHotTopicProofs({ store, ...d })
    expect(none).toMatchObject({ attempted: 0, proven: 0, eligible: 0 })
    expect(d.searchWeb).not.toHaveBeenCalled()
    expect(store.listNewTopics()).toEqual([])

    const second = setup(['Dropped'])
    second.store.applyTopicClassification({ slug: 'Dropped', classification: { marketInfo: true }, interpretedState: 'none' })
    second.store.replaceCapture(capture(['Other'], '2026-12-26T01:40:00.000Z'))
    const d2 = proofDeps()
    const dropped = await processPendingHotTopicProofs({ store: second.store, ...d2 })
    expect(dropped).toMatchObject({ attempted: 1, proven: 1, eligible: 0 })
    expect(second.store.proofs.getProof('Dropped')).toMatchObject({ state: 'proven', eligible: false })
    expect(second.store.listNewTopics()).toEqual([])

    const old = createSquareHotTopicsStore(':memory:')
    old.replaceCapture(capture(['Old'], '2026-12-24T00:00:00.000Z'))
    seedNewTopicProofsOnCapture({ store: old, capturedAt: '2026-12-24T00:00:00.000Z' })
    old.applyTopicClassification({ slug: 'Old', classification: { marketInfo: true }, interpretedState: 'none' })
    const d3 = proofDeps()
    const oldResult = await processPendingHotTopicProofs({ store: old, ...d3 })
    expect(oldResult).toMatchObject({ proven: 1, eligible: 0 })
    expect(old.listNewTopics()).toEqual([])
  })

  it('proven/unproven/filtered/exhausted 同 slug 后续轮 0 次搜索；每轮最多 10 条', async () => {
    const slugs = Array.from({ length: 12 }, (_, index) => `Topic${index}`)
    const { store } = setup(slugs)
    for (const slug of slugs) store.applyTopicClassification({ slug, classification: { marketInfo: true }, interpretedState: 'none' })
    const d = proofDeps()
    const first = await processPendingHotTopicProofs({ store, ...d })
    expect(first.attempted).toBe(10)
    expect(d.searchWeb).toHaveBeenCalledTimes(10)
    const second = await processPendingHotTopicProofs({ store, ...d })
    expect(second.attempted).toBe(2)
    expect(d.searchWeb).toHaveBeenCalledTimes(12)
    const third = await processPendingHotTopicProofs({ store, ...d })
    expect(third.attempted).toBe(0)
    expect(d.searchWeb).toHaveBeenCalledTimes(12)
  })

  it('旧账本行一次性补证：24h 内未推到 proven/eligible 后可读；已推/过期不补；旧行不重写', async () => {
    const store = createSquareHotTopicsStore(':memory:')
    store.replaceCapture(capture(['Old'], '2026-12-25T12:00:00.000Z'))
    store.insertNewTopics({
      capturedAt: '2026-12-25T12:00:00.000Z',
      items: [{ slug: 'Old', topicTag: '#Old', topicUrl: 'https://www.binance.com/zh-CN/square/hashtag/Old', rank: 1, discussingCount: 1000 }]
    })
    store.applyNewTopicsMarketInfo([{ slug: 'Old', marketInfo: true }])
    const d = proofDeps()
    const result = await processPendingHotTopicProofs({ store, ...d })
    expect(result).toMatchObject({ attempted: 1, proven: 1, eligible: 1 })
    expect(store.listNewTopics()).toHaveLength(1)
    expect(store.listNewTopics()[0]?.notifiedAt).toBeUndefined()
    expect(store.listNewTopics()[0]?.proof?.sourceName).toBe('CoinDesk')
    // 第二轮同 slug 不再搜
    await processPendingHotTopicProofs({ store, ...d })
    expect(d.searchWeb).toHaveBeenCalledTimes(1)
  })

  it('搜索/抓取期间掉榜：最终写账本前复核 eligible，不掉榜后仍按旧快照写账本', async () => {
    const { store } = setup(['Alpha'])
    store.applyTopicClassification({ slug: 'Alpha', classification: { marketInfo: true }, interpretedState: 'none' })
    const d = proofDeps()
    const result = await processPendingHotTopicProofs({
      store,
      ...d,
      fetchPage: async () => {
        store.replaceCapture(capture(['Other'], '2026-12-26T01:35:00.000Z'))
        return { status: 200, html: HTML }
      }
    })
    expect(result).toMatchObject({ attempted: 1, proven: 1, eligible: 0 })
    expect(store.proofs.getProof('Alpha')).toMatchObject({ state: 'proven', eligible: false })
    expect(store.listNewTopics()).toEqual([])
  })
})
