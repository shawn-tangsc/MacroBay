import { describe, expect, it, vi } from 'vitest'

import { createNewsSentimentSqliteStore } from '@capabilities/intelligence'
import { configureSourceRegistry } from '@capabilities/data-sources/browser'
import { providerSourceItems, sourceCatalogEntries } from '@capabilities/generated/sourceRegistry'
import { createNewsSentimentQuery } from './newsSentimentQuery'
import { createNewsMaterialStore } from '../store/newsMaterialStore'
import { readNewsInterpretationMaterial } from './newsInterpretationMaterialRead'
import { NEWS_SENTIMENT_ADMISSION_PROMPT_VERSION } from '../schema/newsSentiment'

configureSourceRegistry({ sourceCatalogEntries, providerSourceItems })

const ITEMS = [
  {
    itemId: 'item-a',
    sourceId: 'coindesk-rss',
    title: 'SEC Approves Spot Ethereum ETF Options',
    url: 'https://www.coindesk.com/a',
    publishedAt: '2026-10-24T12:00:00.000Z',
    detectedAt: '2026-10-24T12:01:00.000Z',
    sourceCategory: 'mainstream-news',
    sourceTrust: 'high'
  },
  {
    itemId: 'item-b',
    sourceId: 'binance-announcements',
    title: 'Binance Will Delist XYZ Perpetual',
    url: 'https://www.binance.com/b',
    publishedAt: '2026-10-24T11:00:00.000Z',
    detectedAt: '2026-10-24T11:01:00.000Z',
    sourceCategory: 'exchange-announcement',
    sourceTrust: 'high'
  }
] as never[]

function seed() {
  const store = createNewsSentimentSqliteStore(':memory:')
  store.upsertSentiment({
    itemId: 'item-a',
    sourceId: 'coindesk-rss',
    publishedAt: '2026-10-24T12:00:00.000Z',
    scoredAt: '2026-10-24T12:05:00.000Z',
    polarity: 'bullish',
    strength: 4,
    confidence: 78,
    symbols: ['ETH'],
    reasonCode: 'etf-approval',
    evidenceQuote: 'approved options on spot Ether ETFs',
    engine: 'model',
    modelRef: 'p:m',
    promptVersion: 'news-polarity-v1',
    caveats: []
  })
  store.upsertSentiment({
    itemId: 'item-b',
    sourceId: 'binance-announcements',
    publishedAt: '2026-10-24T11:00:00.000Z',
    scoredAt: '2026-10-24T11:05:00.000Z',
    polarity: 'bearish',
    strength: 4,
    confidence: 75,
    symbols: [],
    reasonCode: 'news.delisting.v1',
    evidenceQuote: 'Binance Will Delist XYZ Perpetual',
    engine: 'model',
    modelRef: 'p:m',
    ruleId: 'news.delisting.v1',
    caveats: []
  })
  return store
}

function query(store: ReturnType<typeof seed>) {
  return createNewsSentimentQuery({
    store,
    pipeline: { listItems: () => ITEMS },
    now: () => '2026-10-24T13:00:00.000Z'
  })
}

describe('newsSentimentQuery', () => {
  it('aggregates the window and maps engine versions', async () => {
    const view = await query(seed()).query({ asOf: '2026-10-24T13:00:00.000Z', window: '24h' })
    expect(view.state).toBe('available')
    expect(view.summary).toMatchObject({ itemCount: 2, engineMix: { model: 2, rules: 0 } })
    // The age badge on a populated card reads the same field the stale empty state does.
    expect(view.latestKnownItemAt).toBe('2026-10-24T12:00:00.000Z')
    expect(view.items.map((item) => item.sourceName)).toEqual(['CoinDesk RSS', 'Binance Announcements'])
  })

  it('filters by symbol scope and direction', async () => {
    const service = query(seed())
    const eth = await service.query({ asOf: '2026-10-24T13:00:00.000Z', window: '24h', scope: 'ETH' })
    expect(eth.summary?.itemCount).toBe(1)
    const bearish = await service.query({ asOf: '2026-10-24T13:00:00.000Z', window: '24h', direction: 'bearish' })
    expect(bearish.summary?.itemCount).toBe(1)
    expect(bearish.items[0]?.itemId).toBe('item-b')
  })

  it('returns only judgments visible at the requested instant', async () => {
    const view = await query(seed()).query({ asOf: '2026-10-24T12:01:00.000Z', window: '24h' })
    expect(view.summary?.itemCount).toBe(1)
    expect(view.items[0]?.itemId).toBe('item-b')
  })

  it('shows the stored Chinese title as displayTitle; without it the view falls back to the original', async () => {
    const store = seed()
    store.upsertSentiment({
      itemId: 'item-a',
      sourceId: 'coindesk-rss',
      publishedAt: '2026-10-24T12:00:00.000Z',
      scoredAt: '2026-10-24T12:06:00.000Z',
      polarity: 'bullish',
      strength: 4,
      confidence: 78,
      symbols: ['ETH'],
      reasonCode: 'etf-approval',
      engine: 'model',
      modelRef: 'p:m',
      promptVersion: 'news-polarity-v5',
      titleZh: 'SEC 批准现货以太坊 ETF 期权',
      caveats: []
    })
    const view = await query(store).query({ asOf: '2026-10-24T13:00:00.000Z', window: '24h' })
    const withTitle = view.items.find((item) => item.itemId === 'item-a')
    expect(withTitle).toMatchObject({ displayTitle: 'SEC 批准现货以太坊 ETF 期权', titleLocale: 'zh-CN', title: 'SEC Approves Spot Ethereum ETF Options' })
    // 没有译文的行不出现 displayTitle（读到的是原文，不是空串）。
    const withoutTitle = view.items.find((item) => item.itemId === 'item-b')
    expect(withoutTitle?.displayTitle).toBeUndefined()
    expect(withoutTitle?.titleLocale).toBeUndefined()
  })

  it('returns empty for a window with no items', async () => {
    const view = await query(seed()).query({ asOf: '2026-10-25T13:00:00.000Z', window: '1h' })
    expect(view.state).toBe('empty')
  })
})

describe('auto analysis state lookup for story-key-less admission rows', () => {
  it('falls back to item:<itemId> for rows without a storyKey and shows queued/running/skipped tags', async () => {
    const readAutoAnalysis = vi.fn(async () => new Map<string, unknown>([
      ['item:item-a', { state: 'pending', runStatus: 'running' }],
      ['item:item-b', { state: 'not-triggered', reasonCode: 'market-state-cooldown' }]
    ])) as never
    const view = await createNewsSentimentQuery({
      store: seed(),
      pipeline: { listItems: () => ITEMS },
      readAutoAnalysis,
      now: () => '2026-10-24T13:00:00.000Z'
    }).query({ asOf: '2026-10-24T13:00:00.000Z', window: '24h' })
    expect(view.state).toBe('available')
    expect(readAutoAnalysis).toHaveBeenCalledTimes(1)
    expect((readAutoAnalysis as unknown as { mock: { calls: Array<[{ storyKeys: string[] }]> } }).mock.calls[0]![0].storyKeys)
      .toEqual(['item:item-a', 'item:item-b'])
    expect(view.items.find((item) => item.itemId === 'item-a')?.autoAnalysis)
      .toEqual({ state: 'pending', runStatus: 'running' })
    expect(view.items.find((item) => item.itemId === 'item-b')?.autoAnalysis)
      .toEqual({ state: 'not-triggered', reasonCode: 'market-state-cooldown' })
  })

  it('keeps the storyKey lookup when a storyKey exists and never falls back to item:<itemId> for it', async () => {
    const store = createNewsSentimentSqliteStore(':memory:')
    store.upsertSentiment({
      itemId: 'item-a',
      sourceId: 'coindesk-rss',
      publishedAt: '2026-10-24T12:00:00.000Z',
      scoredAt: '2026-10-24T12:05:00.000Z',
      polarity: 'bullish',
      strength: 4,
      confidence: 78,
      symbols: ['ETH'],
      reasonCode: 'etf-approval',
      evidenceQuote: 'approved options on spot Ether ETFs',
      engine: 'model',
      modelRef: 'p:m',
      promptVersion: 'news-polarity-v1',
      storyKey: 'story:2026-10-24:eth-etf',
      caveats: []
    })
    store.upsertSentiment({
      itemId: 'item-b',
      sourceId: 'binance-announcements',
      publishedAt: '2026-10-24T11:00:00.000Z',
      scoredAt: '2026-10-24T11:05:00.000Z',
      polarity: 'bearish',
      strength: 4,
      confidence: 75,
      symbols: [],
      reasonCode: 'news.delisting.v1',
      evidenceQuote: 'Binance Will Delist XYZ Perpetual',
      engine: 'model',
      modelRef: 'p:m',
      ruleId: 'news.delisting.v1',
      caveats: []
    })
    const readAutoAnalysis = vi.fn(async () => new Map<string, unknown>([
      ['story:2026-10-24:eth-etf', { state: 'published' }],
      ['item:item-a', { state: 'not-triggered', reasonCode: 'sentiment-stale' }],
      ['item:item-b', { state: 'no-record' }]
    ])) as never
    const view = await createNewsSentimentQuery({
      store,
      pipeline: { listItems: () => ITEMS },
      readAutoAnalysis,
      now: () => '2026-10-24T13:00:00.000Z'
    }).query({ asOf: '2026-10-24T13:00:00.000Z', window: '24h' })
    expect((readAutoAnalysis as unknown as { mock: { calls: Array<[{ storyKeys: string[] }]> } }).mock.calls[0]![0].storyKeys)
      .toEqual(['story:2026-10-24:eth-etf', 'item:item-b'])
    expect(view.items.find((item) => item.itemId === 'item-a')?.autoAnalysis).toEqual({ state: 'published' })
    expect(view.items.find((item) => item.itemId === 'item-b')?.autoAnalysis).toEqual({ state: 'no-record' })
  })

  it('leaves a storyKey row without its own record empty instead of borrowing item:<itemId>', async () => {
    const store = createNewsSentimentSqliteStore(':memory:')
    store.upsertSentiment({
      itemId: 'item-a',
      sourceId: 'coindesk-rss',
      publishedAt: '2026-10-24T12:00:00.000Z',
      scoredAt: '2026-10-24T12:05:00.000Z',
      polarity: 'bullish',
      strength: 4,
      confidence: 78,
      symbols: ['ETH'],
      reasonCode: 'etf-approval',
      evidenceQuote: 'approved options on spot Ether ETFs',
      engine: 'model',
      modelRef: 'p:m',
      promptVersion: 'news-polarity-v1',
      storyKey: 'story:2026-10-24:eth-etf',
      caveats: []
    })
    const readAutoAnalysis = vi.fn(async () => new Map<string, unknown>([
      ['item:item-a', { state: 'published' }]
    ])) as never
    const view = await createNewsSentimentQuery({
      store,
      pipeline: { listItems: () => ITEMS },
      readAutoAnalysis,
      now: () => '2026-10-24T13:00:00.000Z'
    }).query({ asOf: '2026-10-24T13:00:00.000Z', window: '24h' })
    expect((readAutoAnalysis as unknown as { mock: { calls: Array<[{ storyKeys: string[] }]> } }).mock.calls[0]![0].storyKeys)
      .toEqual(['story:2026-10-24:eth-etf'])
    expect(view.items[0]?.autoAnalysis).toBeUndefined()
  })
})

describe('the widest window is capped at 100 rows', () => {
  // The UI no longer calls this window "all": it returns at most 100 rows, and the label says so.
  // This is the other half of that promise — 120 stored judgments really do come back as 100.
  it('returns the newest 100 of 120 rows', async () => {
    const store = createNewsSentimentSqliteStore(':memory:')
    // 元素类型按 `listItems()` 实际读到的字段收窄：查询只读 itemId/title，条目本身由夹具给出。
    const items: Array<{ itemId: string; sourceId: string; title: string; publishedAt: string }> = []
    for (let index = 0; index < 120; index += 1) {
      const at = new Date(Date.UTC(2026, 9, 24, 0, index, 0)).toISOString()
      items.push({ itemId: `item-${index}`, sourceId: 'coindesk-rss', title: `News ${index}`, publishedAt: at })
      store.upsertSentiment({
        itemId: `item-${index}`, sourceId: 'coindesk-rss', publishedAt: at, scoredAt: at,
        polarity: 'neutral', strength: 1, confidence: 50, symbols: [], reasonCode: 'news.no-rule.v1',
        engine: 'model', modelRef: 'p:m', ruleId: 'news.no-rule.v1', caveats: []
      })
    }
    const view = await createNewsSentimentQuery({
      store,
      pipeline: { listItems: () => items as never },
      now: () => '2026-10-24T13:00:00.000Z'
    }).query({ asOf: '2026-10-24T13:00:00.000Z', window: 'all', limit: 500 })
    expect(view.items).toHaveLength(100)
    expect(view.items[0]?.itemId).toBe('item-119')
  })
})

describe('real-stage read port extensions', () => {
  it('emits eventKind and explicit judgmentState (judged / admission-only)', async () => {
    const store = createNewsSentimentSqliteStore(':memory:')
    const items = [
      { itemId: 'item-judged', sourceId: 'coindesk-rss', title: 'SEC approves ETF listing', publishedAt: '2026-10-24T12:00:00.000Z' },
      { itemId: 'item-admission', sourceId: 'binance-square-news', title: 'Exchange lists new perpetual contract', publishedAt: '2026-10-24T11:00:00.000Z' }
    ] as never[]
    store.upsertSentiment({
      itemId: 'item-judged', sourceId: 'coindesk-rss', publishedAt: '2026-10-24T12:00:00.000Z',
      scoredAt: '2026-10-24T12:05:00.000Z', polarity: 'bullish', strength: 4, confidence: 78,
      symbols: ['ETH'], reasonCode: 'etf-approval', eventKind: 'listing', engine: 'model',
      modelRef: 'p:m', promptVersion: 'news-polarity-v6', caveats: []
    })
    store.upsertSentiment({
      itemId: 'item-admission', sourceId: 'binance-square-news', publishedAt: '2026-10-24T11:00:00.000Z',
      scoredAt: '2026-10-24T11:05:00.000Z', polarity: 'neutral', symbols: [],
      reasonCode: 'other', eventKind: 'other', engine: 'model', modelRef: 'p:m',
      promptVersion: NEWS_SENTIMENT_ADMISSION_PROMPT_VERSION, caveats: []
    })
    const view = await createNewsSentimentQuery({
      store, pipeline: { listItems: () => items }, now: () => '2026-10-24T13:00:00.000Z'
    }).query({ asOf: '2026-10-24T13:00:00.000Z', window: '24h' })
    const judged = view.items.find((item) => item.itemId === 'item-judged')
    expect(judged?.eventKind).toBe('listing')
    expect(judged?.judgmentState).toBe('judged')
    const admission = view.items.find((item) => item.itemId === 'item-admission')
    expect(admission?.eventKind).toBe('other')
    expect(admission?.judgmentState).toBe('admission-only')
  })

  it('getItem adds factText/bodyChars/bodyState and takes latest interpretation material by row.at', async () => {
    const store = seed()
    store.upsertDocument({
      itemId: 'item-a', sourceId: 'coindesk-rss', url: 'https://www.coindesk.com/a',
      fetchedAt: '2026-10-24T12:01:00.000Z', bodyText: 'full body text', bodyChars: 14, state: 'available'
    })
    store.upsertSentiment({
      itemId: 'item-a', sourceId: 'coindesk-rss', publishedAt: '2026-10-24T12:00:00.000Z',
      scoredAt: '2026-10-24T12:06:00.000Z', polarity: 'bullish', strength: 4, confidence: 78,
      symbols: ['ETH'], reasonCode: 'etf-approval', eventKind: 'etf-approval',
      factText: '事实句', engine: 'model', modelRef: 'p:m', promptVersion: 'news-polarity-v6', caveats: []
    })
    const materials = createNewsMaterialStore(':memory:')
    // 新的一行先写（ordinal 0），旧的一行后写（ordinal 1）——数组末项不是最新。
    materials.append([
      { itemId: 'item-a', field: 'interpretation_fact', source: 'interpretation', textValue: '最新的事实', at: '2026-10-24T12:20:00.000Z' },
      { itemId: 'item-a', field: 'market', source: 'interpretation', textValue: '最新的市场影响', at: '2026-10-24T12:20:00.000Z' },
      { itemId: 'item-a', field: 'interpretation_fact', source: 'interpretation', textValue: '旧的事实', at: '2026-10-24T12:10:00.000Z' },
      { itemId: 'item-a', field: 'market', source: 'interpretation', textValue: '旧的市场影响', at: '2026-10-24T12:10:00.000Z' }
    ])
    const detail = await createNewsSentimentQuery({
      store, pipeline: { listItems: () => ITEMS },
      readInterpretationMaterial: (itemId: string) => readNewsInterpretationMaterial(materials, itemId),
      now: () => '2026-10-24T13:00:00.000Z'
    }).getItem({ itemId: 'item-a', asOf: '2026-10-24T13:00:00.000Z' })
    expect(detail).toMatchObject({
      eventKind: 'etf-approval',
      judgmentState: 'judged',
      factText: '事实句',
      bodyChars: 14,
      bodyState: 'available',
      interpretationFact: '最新的事实',
      market: '最新的市场影响',
      bodyExcerpt: 'full body text'
    })
  })

  it('getItem reports failed document state without inventing body text', async () => {
    const store = seed()
    store.upsertDocument({
      itemId: 'item-b', sourceId: 'binance-announcements', url: 'https://www.binance.com/b',
      fetchedAt: '2026-10-24T11:01:00.000Z', bodyChars: 0, state: 'failed', failureCode: 'http-403'
    })
    const detail = await createNewsSentimentQuery({
      store, pipeline: { listItems: () => ITEMS }, now: () => '2026-10-24T13:00:00.000Z'
    }).getItem({ itemId: 'item-b', asOf: '2026-10-24T13:00:00.000Z' })
    expect(detail).toMatchObject({ bodyChars: 0, bodyState: 'failed' })
    expect(detail?.bodyExcerpt).toBeUndefined()
    expect(detail?.interpretationFact).toBeUndefined()
    expect(detail?.market).toBeUndefined()
  })

  it('filters the window on the service side (1h excludes older rows, 4h keeps them)', async () => {
    const service = query(seed())
    const oneHour = await service.query({ asOf: '2026-10-24T13:10:00.000Z', window: '1h' })
    expect(oneHour.state).toBe('empty')
    const fourHours = await service.query({ asOf: '2026-10-24T13:10:00.000Z', window: '4h' })
    expect(fourHours.items.map((item) => item.itemId).sort()).toEqual(['item-a', 'item-b'])
  })
})

describe('the source filter lists the sources a reader can actually pick', () => {
  const readiness = {
    total: 6, enabledCount: 3, failedCount: 0, neverRanCount: 0,
    failedSourceIds: [], neverRanSourceIds: [],
    enabledSourceIds: ['coindesk-rss', 'federal-reserve-rss', 'cftc-rss']
  }

  it('includes a source that is on but has no row in this window', async () => {
    // 用户 2026-11-26：Fed 一天只出几篇，安静的时段下拉里只剩有判定的 4 个源，读者没法选中它看空态。
    const view = await createNewsSentimentQuery({
      store: seed(),
      pipeline: { listItems: () => ITEMS },
      readSourceReadiness: async () => readiness,
      now: () => '2026-10-24T13:00:00.000Z'
    }).query({ asOf: '2026-10-24T13:00:00.000Z', window: '24h' })

    const ids = (view.availableSources ?? []).map((source) => source.sourceId)
    expect(ids).toEqual(expect.arrayContaining(['coindesk-rss', 'federal-reserve-rss', 'cftc-rss']))
    // 名字取注册表里的读者可见名，不是 id。
    expect(view.availableSources?.find((source) => source.sourceId === 'federal-reserve-rss')?.sourceName)
      .toBe('Federal Reserve RSS')
  })

  it('keeps a source that has rows even when it is switched off now', async () => {
    const view = await createNewsSentimentQuery({
      store: seed(),
      pipeline: { listItems: () => ITEMS },
      readSourceReadiness: async () => ({ ...readiness, enabledSourceIds: ['federal-reserve-rss'] }),
      now: () => '2026-10-24T13:00:00.000Z'
    }).query({ asOf: '2026-10-24T13:00:00.000Z', window: '24h' })

    const ids = (view.availableSources ?? []).map((source) => source.sourceId)
    expect(ids).toEqual(expect.arrayContaining(['binance-announcements', 'coindesk-rss', 'federal-reserve-rss']))
  })
})

describe('empty windows carry their cause', () => {
  const readiness = {
    total: 4, enabledCount: 4, failedCount: 1, neverRanCount: 0,
    failedSourceIds: ['sec-rss'], neverRanSourceIds: [],
    lastSuccessAt: '2026-10-24T12:00:00.000Z'
  }

  it('reports the newest judgment even when it is outside the window', async () => {
    // Without this the DTO cannot tell "this hour had no news" from "nothing arrived since yesterday".
    const view = await createNewsSentimentQuery({
      store: seed(),
      pipeline: { listItems: () => ITEMS },
      readSourceReadiness: async () => readiness,
      now: () => '2026-10-25T13:00:00.000Z'
    }).query({ asOf: '2026-10-25T13:00:00.000Z', window: '1h' })
    expect(view.state).toBe('empty')
    expect(view.latestKnownItemAt).toBe('2026-10-24T12:00:00.000Z')
    expect(view.readiness).toEqual(readiness)
  })

  it('stays readable when the source status itself fails', async () => {
    const view = await createNewsSentimentQuery({
      store: seed(),
      pipeline: { listItems: () => ITEMS },
      readSourceReadiness: async () => { throw new Error('sources down') },
      now: () => '2026-10-24T13:00:00.000Z'
    }).query({ asOf: '2026-10-24T13:00:00.000Z', window: '24h' })
    expect(view.state).toBe('available')
    expect(view.readiness).toBeUndefined()
  })
})

describe('lightweight single-source supplement (lists source fallback)', () => {
  const readiness = {
    total: 4, enabledCount: 4, failedCount: 1, neverRanCount: 0,
    failedSourceIds: ['sec-rss'], neverRanSourceIds: [],
    lastSuccessAt: '2026-10-24T12:00:00.000Z'
  }

  it('returns only the newest item of the requested source and skips readiness/autoAnalysis/summary', async () => {
    const readSourceReadiness = vi.fn(async () => readiness)
    const readAutoAnalysis = vi.fn(async () => new Map([['story-a', { state: 'published' as const }]]))
    const view = await createNewsSentimentQuery({
      store: seed(),
      pipeline: { listItems: () => ITEMS },
      readSourceReadiness,
      readAutoAnalysis,
      now: () => '2026-10-24T13:00:00.000Z'
    }).query({
      asOf: '2026-10-24T13:00:00.000Z', window: '24h', sourceId: 'coindesk-rss', limit: 1, lightweight: true
    })
    expect(view.state).toBe('available')
    expect(view.items.map((item) => item.itemId)).toEqual(['item-a'])
    expect(view.items[0]?.autoAnalysis).toBeUndefined()
    expect(view.readiness).toBeUndefined()
    expect(view.availableSources).toBeUndefined()
    expect(view.latestKnownItemAt).toBeUndefined()
    expect(view.summary).toBeUndefined()
    expect(view.modelUnavailable).toBeUndefined()
    expect(readSourceReadiness).not.toHaveBeenCalled()
    expect(readAutoAnalysis).not.toHaveBeenCalled()
  })

  it('empty lightweight supplement does not run unjudged audit/readiness/judging state', async () => {
    const store = createNewsSentimentSqliteStore(':memory:')
    const getLatestSentiment = vi.fn(() => { throw new Error('lightweight must not audit unjudged items') })
    const readSourceReadiness = vi.fn(async () => readiness)
    const readJudgingState = vi.fn(async () => 'model-off' as const)
    const view = await createNewsSentimentQuery({
      // 两个 admitted item 都没有判定行：完整 query 会逐条走 getLatestSentiment 做未判定审计。
      store: { ...store, getLatestSentiment } as typeof store,
      pipeline: { listItems: () => ITEMS },
      readSourceReadiness,
      readJudgingState,
      now: () => '2026-10-24T13:00:00.000Z'
    }).query({
      asOf: '2026-10-24T13:00:00.000Z', window: '24h', sourceId: 'federal-reserve-rss', limit: 1, lightweight: true
    })
    expect(view.state).toBe('empty')
    expect(view.items).toEqual([])
    expect(view.unjudgedInWindow).toBeUndefined()
    expect(view.unjudgedCause).toBeUndefined()
    expect(view.readiness).toBeUndefined()
    expect(view.latestKnownItemAt).toBeUndefined()
    expect(readSourceReadiness).not.toHaveBeenCalled()
    expect(readJudgingState).not.toHaveBeenCalled()
    expect(getLatestSentiment).not.toHaveBeenCalled()
  })

  it('omitting the flag keeps the full read: readiness runs and is returned', async () => {
    const readSourceReadiness = vi.fn(async () => readiness)
    const view = await createNewsSentimentQuery({
      store: seed(),
      pipeline: { listItems: () => ITEMS },
      readSourceReadiness,
      now: () => '2026-10-24T13:00:00.000Z'
    }).query({ asOf: '2026-10-24T13:00:00.000Z', window: '24h', sourceId: 'coindesk-rss', limit: 1 })
    expect(readSourceReadiness).toHaveBeenCalledTimes(1)
    expect(view.readiness).toEqual(readiness)
    expect(view.latestKnownItemAt).toBe('2026-10-24T12:00:00.000Z')
  })
})

describe('source filter pushed into the store (more than 500 rows in the window)', () => {
  const asOf = '2026-10-24T13:00:00.000Z'
  const base = Date.parse('2026-10-24T12:00:00.000Z')
  const items: Array<{ itemId: string; sourceId: string; title: string; publishedAt: string }> = []
  const store = createNewsSentimentSqliteStore(':memory:')
  for (let index = 0; index < 600; index += 1) {
    const publishedAt = new Date(base - index * 1_000).toISOString()
    items.push({ itemId: `item-high-${index}`, sourceId: 'binance-square-news', title: `High ${index}`, publishedAt })
    store.upsertSentiment({
      itemId: `item-high-${index}`, sourceId: 'binance-square-news', publishedAt, scoredAt: publishedAt,
      polarity: 'neutral', strength: 1, confidence: 50, symbols: [], reasonCode: 'news.no-rule.v1',
      engine: 'model', modelRef: 'p:m', ruleId: 'news.no-rule.v1', caveats: []
    })
  }
  const lowPublishedAt = '2026-10-24T11:00:00.000Z'
  items.push({ itemId: 'item-low-x', sourceId: 'x-articles', title: 'X long article', publishedAt: lowPublishedAt })
  store.upsertSentiment({
    itemId: 'item-low-x', sourceId: 'x-articles', publishedAt: lowPublishedAt, scoredAt: lowPublishedAt,
    polarity: 'neutral', strength: 1, confidence: 50, symbols: [], reasonCode: 'news.no-rule.v1',
    engine: 'model', modelRef: 'p:m', ruleId: 'news.no-rule.v1', caveats: []
  })
  const service = () => createNewsSentimentQuery({
    store,
    pipeline: { listItems: () => items as never },
    now: () => asOf
  })

  it('store 的 sourceId 下推到 SQL：全源 500 行看不到的旧低频源，按 source 能取到', () => {
    const globalRows = store.listLatestSentiment({ from: '1970-01-01T00:00:00.000Z', to: asOf, limit: 500 })
    expect(globalRows).toHaveLength(500)
    expect(globalRows.some((row) => row.itemId === 'item-low-x')).toBe(false)
    const xRows = store.listLatestSentiment({
      from: '1970-01-01T00:00:00.000Z', to: asOf, limit: 500, sourceId: 'x-articles'
    })
    expect(xRows.map((row) => row.itemId)).toEqual(['item-low-x'])
  })

  it('完整查询带 sourceId 能取到 600 条高频之外的低频 X 帖，availableSources 仍保留全源窗口', async () => {
    const main = await service().query({ asOf, window: '24h', limit: 100 })
    expect(main.items).toHaveLength(100)
    expect(main.items.some((item) => item.sourceId === 'x-articles')).toBe(false)
    const view = await service().query({ asOf, window: '24h', sourceId: 'x-articles', limit: 1 })
    expect(view.state).toBe('available')
    expect(view.items.map((item) => item.itemId)).toEqual(['item-low-x'])
    const sourceIds = (view.availableSources ?? []).map((source) => source.sourceId)
    // 来源选项仍按「窗口内全源（全局上限内）」给，不会因为 sourceId 下推而只剩 x-articles。
    expect(sourceIds).toContain('binance-square-news')
    expect(sourceIds).not.toEqual(['x-articles'])
  })

  it('轻量单源补查带 sourceId 能取到 600 条高频之外的低频 X 帖', async () => {
    const view = await service().query({
      asOf, window: '24h', sourceId: 'x-articles', limit: 1, lightweight: true
    })
    expect(view.state).toBe('available')
    expect(view.items.map((item) => item.itemId)).toEqual(['item-low-x'])
  })
})

describe('an empty window that actually has unjudged news', () => {
  // 2026-11-18：规则没命中就不再写判定行，于是「窗口里没有行」可能意味着「有新闻但还没判」。
  // 两者在界面上都是空列表，但「这段时间没有相关消息」在后者是假话。
  const unjudgedItem = {
    itemId: 'item-unjudged',
    sourceId: 'coindesk-rss',
    title: 'Bitcoin holds near $65,000 as volumes fade',
    publishedAt: '2026-10-24T12:30:00.000Z'
  }

  it('reports how many stories are waiting for a judgment, and why when we know', async () => {
    const view = await createNewsSentimentQuery({
      store: createNewsSentimentSqliteStore(':memory:'),
      pipeline: { listItems: () => [unjudgedItem] as never },
      readJudgingState: async () => 'model-off',
      now: () => '2026-10-24T13:00:00.000Z'
    }).query({ asOf: '2026-10-24T13:00:00.000Z', window: '24h' })

    expect(view.state).toBe('empty')
    expect(view.unjudgedInWindow).toBe(1)
    expect(view.unjudgedCause).toBe('model-off')
  })

  it('says nothing about the cause when the model state cannot be read', async () => {
    const view = await createNewsSentimentQuery({
      store: createNewsSentimentSqliteStore(':memory:'),
      pipeline: { listItems: () => [unjudgedItem] as never },
      readJudgingState: async () => { throw new Error('settings down') },
      now: () => '2026-10-24T13:00:00.000Z'
    }).query({ asOf: '2026-10-24T13:00:00.000Z', window: '24h' })

    expect(view.unjudgedInWindow).toBe(1)
    expect(view.unjudgedCause).toBeUndefined()
  })

  it('does not count routine notices as stories waiting to be judged', async () => {
    const view = await createNewsSentimentQuery({
      store: createNewsSentimentSqliteStore(':memory:'),
      pipeline: {
        listItems: () => [{
          ...unjudgedItem,
          itemId: 'item-maintenance',
          title: 'OKX to Perform Scheduled Maintenance on the RFQ System'
        }] as never
      },
      now: () => '2026-10-24T13:00:00.000Z'
    }).query({ asOf: '2026-10-24T13:00:00.000Z', window: '24h' })

    expect(view.state).toBe('empty')
    expect(view.unjudgedInWindow).toBeUndefined()
  })

  it('stays a plain quiet window when nothing arrived at all', async () => {
    const view = await createNewsSentimentQuery({
      store: createNewsSentimentSqliteStore(':memory:'),
      pipeline: { listItems: () => [] as never },
      now: () => '2026-10-24T13:00:00.000Z'
    }).query({ asOf: '2026-10-24T13:00:00.000Z', window: '24h' })

    expect(view.state).toBe('empty')
    expect(view.unjudgedInWindow).toBeUndefined()
  })
})

describe('seven-day window', () => {
  // Regression: '7d' is not a sentiment horizon, so the aggregate filtered every signal out and
  // reported "0 directional / score 0 / neutral" for a window full of directional items. The query
  // now publishes no summary at all for windows it cannot express — absence, not a fake zero.
  it('returns the items but publishes no summary it cannot compute', async () => {
    const store = seed()
    store.upsertSentiment({
      itemId: 'item-3d',
      sourceId: 'coindesk-rss',
      publishedAt: '2026-10-21T12:00:00.000Z',
      scoredAt: '2026-10-21T12:05:00.000Z',
      polarity: 'bearish',
      strength: 5,
      confidence: 80,
      symbols: ['BTC'],
      reasonCode: 'exploit',
      engine: 'model',
      modelRef: 'p:m',
      promptVersion: 'news-polarity-v1',
      caveats: []
    })
    const view = await createNewsSentimentQuery({
      store,
      pipeline: { listItems: () => [...ITEMS, { itemId: 'item-3d', sourceId: 'coindesk-rss', title: 'Exchange exploit', publishedAt: '2026-10-21T12:00:00.000Z' }] as never },
      now: () => '2026-10-24T13:00:00.000Z'
    }).query({ asOf: '2026-10-24T13:00:00.000Z', window: '7d' })
    expect(view.state).toBe('available')
    expect(view.items.map((item) => item.itemId)).toContain('item-3d')
    expect(view.summary).toBeUndefined()
  })

  it('still summarizes the windows that have a real horizon', async () => {
    const view = await query(seed()).query({ asOf: '2026-10-24T13:00:00.000Z', window: '24h' })
    expect(view.summary?.directionalCount).toBeGreaterThan(0)
  })
})

describe('all-time window', () => {
  it('returns rows older than seven days', async () => {
    const store = seed()
    store.upsertSentiment({
      itemId: 'item-old', sourceId: 'sec-rss', publishedAt: '2026-01-01T00:00:00.000Z', scoredAt: '2026-01-01T00:05:00.000Z',
      polarity: 'neutral', strength: 1, confidence: 50, symbols: [], reasonCode: 'news.no-rule.v1', engine: 'model', modelRef: 'p:m', caveats: []
    })
    const view = await createNewsSentimentQuery({
      store,
      pipeline: { listItems: () => [...ITEMS, { itemId: 'item-old', sourceId: 'sec-rss', title: 'Old SEC notice', publishedAt: '2026-01-01T00:00:00.000Z' }] as never },
      now: () => '2026-10-24T13:00:00.000Z'
    }).query({ asOf: '2026-10-24T13:00:00.000Z', window: 'all' })
    expect(view.state).toBe('available')
    expect(view.items.map((item) => item.itemId)).toContain('item-old')
  })
})

describe('读取失败必须说清是哪一种（2026-12-02）', () => {
  it('names a bad input instead of a generic unavailable', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const view = await createNewsSentimentQuery({
        store: seed(), pipeline: { listItems: () => ITEMS },
        now: () => '2026-10-24T13:00:00.000Z'
      }).query({ asOf: 'not-a-time', window: '24h' } as never)
      expect(view.state).toBe('unavailable')
      expect(warn.mock.calls.map(call => String(call[0])).join('\n')).toContain('"reason":"query-invalid-input"')
    } finally { warn.mockRestore() }
  })

  it('names the thrown error when the read itself fails', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const brokenStore = { listLatestSentiment: () => { throw new Error('storage-unavailable') } } as never
      const view = await createNewsSentimentQuery({
        store: brokenStore, pipeline: { listItems: () => ITEMS },
        now: () => '2026-10-24T13:00:00.000Z'
      }).query({ asOf: '2026-10-24T13:00:00.000Z', window: '24h' })
      expect(view.state).toBe('unavailable')
      const logged = warn.mock.calls.map(call => String(call[0])).join('\n')
      expect(logged).toContain('"reason":"query-threw"')
      expect(logged).toContain('storage-unavailable')
    } finally { warn.mockRestore() }
  })
})

describe('newsSentimentQuery 四问链路的记录字段', () => {
  function storeWith(records: Parameters<ReturnType<typeof createNewsSentimentSqliteStore>['upsertSentiment']>[0][]) {
    const store = createNewsSentimentSqliteStore(':memory:')
    for (const record of records) store.upsertSentiment(record)
    return store
  }

  it('理由与语言快照进视图；标题语言按记录判，不按当前界面语言', async () => {
    const store = storeWith([
      {
        itemId: 'item-a',
        sourceId: 'coindesk-rss',
        publishedAt: '2026-10-24T12:00:00.000Z',
        scoredAt: '2026-10-24T12:05:00.000Z',
        polarity: 'bullish',
        strength: 4,
        symbols: ['ETH'],
        reasonCode: 'etf-approval',
        engine: 'model',
        modelRef: 'p:m',
        caveats: [],
        titleZh: '美国证监会批准现货以太坊 ETF 期权',
        scoredLanguage: 'zh-CN',
        reasonText: 'ETF 期权获批扩大机构参与渠道',
        reasonState: 'done',
        titleTranslationState: 'done'
      },
      {
        itemId: 'item-b',
        sourceId: 'binance-announcements',
        publishedAt: '2026-10-24T11:00:00.000Z',
        scoredAt: '2026-10-24T11:05:00.000Z',
        polarity: 'bearish',
        strength: 4,
        symbols: [],
        reasonCode: 'news.delisting.v1',
        engine: 'model',
        modelRef: 'p:m',
        caveats: [],
        scoredLanguage: 'en-US',
        reasonText: 'A venue is dropping a perpetual, cutting access for holders.',
        reasonState: 'done',
        titleTranslationState: 'not-needed'
      }
    ])
    const view = await query(store).query({ asOf: '2026-10-24T13:00:00.000Z', window: '24h' })
    const a = view.items.find((item) => item.itemId === 'item-a')!
    const b = view.items.find((item) => item.itemId === 'item-b')!
    expect(a.reasonText).toBe('ETF 期权获批扩大机构参与渠道')
    expect(a.scoredLanguage).toBe('zh-CN')
    // 中文译文语言＝这条记录评分时的语言，来自 scored_language，不是写死的字面量。
    expect(a.displayTitle).toBe('美国证监会批准现货以太坊 ETF 期权')
    expect(a.titleLocale).toBe('zh-CN')
    // 四问链路不问置信：视图里缺席，不是 0。
    expect(a.confidence).toBeUndefined()
    // 英文界面：整问跳过，没有译文、语言快照是 en-US。
    expect(b.titleTranslationState).toBe('not-needed')
    expect(b.scoredLanguage).toBe('en-US')
    expect(b.displayTitle).toBeUndefined()
    expect(b.confidence).toBeUndefined()
  })

  it('旧行（有译文、没有语言快照）：titleLocale 回落 zh-CN，不被新语义弄丢', async () => {
    const store = storeWith([
      {
        itemId: 'item-a',
        sourceId: 'coindesk-rss',
        publishedAt: '2026-10-24T12:00:00.000Z',
        scoredAt: '2026-10-24T12:05:00.000Z',
        polarity: 'bullish',
        strength: 4,
        confidence: 70,
        symbols: ['ETH'],
        reasonCode: 'etf-approval',
        engine: 'model',
        modelRef: 'p:m',
        caveats: [],
        titleZh: '旧行译文'
      }
    ])
    const view = await query(store).query({ asOf: '2026-10-24T13:00:00.000Z', window: '24h' })
    const a = view.items.find((item) => item.itemId === 'item-a')!
    expect(a.titleLocale).toBe('zh-CN')
    expect(a.scoredLanguage).toBeUndefined()
    expect(a.reasonText).toBeUndefined()
    expect(a.confidence).toBe(70)
  })
})

describe('getItem analysis injection', () => {
  it('attaches the analysis read view and maps reader failures to failed', async () => {
    const ok = await createNewsSentimentQuery({
      store: seed(),
      pipeline: { listItems: () => ITEMS },
      readNewsAnalysis: async () => ({ state: 'available', detail: { audienceText: '做市商' } }),
      now: () => '2026-10-24T13:00:00.000Z'
    }).getItem({ itemId: 'item-a', asOf: '2026-10-24T13:00:00.000Z' })
    expect(ok?.analysis).toEqual({ state: 'available', detail: { audienceText: '做市商' } })

    const failed = await createNewsSentimentQuery({
      store: seed(),
      pipeline: { listItems: () => ITEMS },
      readNewsAnalysis: async () => { throw new Error('analysis store down') },
      now: () => '2026-10-24T13:00:00.000Z'
    }).getItem({ itemId: 'item-a', asOf: '2026-10-24T13:00:00.000Z' })
    expect(failed?.analysis).toEqual({ state: 'failed', reason: 'analysis store down' })
  })
})
