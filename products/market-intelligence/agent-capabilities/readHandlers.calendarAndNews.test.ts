import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { JobRuntime } from '@platform/jobs'

import {
  handleGetNewsMaterial,
  handleGetNewsSentimentItem,
  handleQueryNewsSentiment
} from './readHandlers'

/** The composition root builds the module once; the handler reads the instance from its deps. */
let injectedModule: unknown
const injectModule = (value: unknown) => { injectedModule = value }

const deps = {
  jobRuntime: {} as JobRuntime,
    // Read lazily: these deps objects are built once, while each case injects its own module.
    get intelligenceModule() { return injectedModule as never },
  getAppLanguage: async () => 'zh-CN' as const,
  macroCalendarOps: {} as never,
  crossAssetOps: {} as never
}

function moduleWith(parts: {
  official?: unknown
  market?: unknown
  marketThrows?: boolean
  newsQuery?: unknown
}) {
  return {
    publicQueryService: {
      queryMacroEconomicCalendarMonth: vi.fn(async () => parts.official ?? { state: 'available', events: [] }),
      queryMarketCalendarMonth: vi.fn(() => {
        if (parts.marketThrows) throw new Error('market unavailable')
        return parts.market ?? { state: 'available', events: [] }
      })
    },
    newsSentiment: { query: parts.newsQuery }
  }
}

beforeEach(() => {
  injectedModule = undefined
})

describe('news sentiment handlers', () => {
  it('passes the filters through and returns the view untouched', async () => {
    const query = vi.fn(async () => ({ state: 'available', items: [{ itemId: 'a' }], caveats: [] }))
    injectModule(moduleWith({ newsQuery: { query, getItem: vi.fn() } }) as never)

    const input = { asOf: '2026-10-28T06:50:04.794Z', window: '24h', direction: 'bearish', limit: 10 }
    const result = await handleQueryNewsSentiment(input, deps)

    expect(query).toHaveBeenCalledWith(input)
    expect(result).toMatchObject({ state: 'available' })
  })

  it('reports unavailable when the sentiment store is not wired', async () => {
    injectModule(moduleWith({}) as never)

    const result = await handleQueryNewsSentiment(
      { asOf: '2026-10-28T06:50:04.794Z', window: '24h' },
      deps
    ) as never as { state: string; items: unknown[]; caveats: string[] }

    expect(result.state).toBe('unavailable')
    expect(result.items).toEqual([])
    expect(result.caveats).toEqual(['news-sentiment-unavailable'])
  })

  it('returns the item detail and says unavailable when it is missing', async () => {
    const getItem = vi.fn(async () => ({ itemId: 'a', title: 'Headline' }))
    injectModule(moduleWith({ newsQuery: { query: vi.fn(), getItem } }) as never)

    await expect(handleGetNewsSentimentItem({ itemId: 'a', asOf: '2026-10-28T06:50:04.794Z' }, deps)).resolves.toEqual({
      state: 'available',
      item: { itemId: 'a', title: 'Headline' }
    })

    getItem.mockResolvedValueOnce(undefined as never)
    await expect(handleGetNewsSentimentItem({ itemId: 'b', asOf: '2026-10-28T06:50:04.794Z' }, deps)).resolves.toEqual({
      state: 'unavailable',
      itemId: 'b'
    })
  })
})

describe('get_news_material：新闻判读素材（2026-12-13 用户：巳蛇直接问申猴要结论）', () => {
  const materials = {
    text: { event_kind: '大额转账', interpretation_fact: '某交易所转出 1 万枚 BTC', audience: '持仓读者', transmission: '卖压上升', invalidation: '资金回流', economic_impact: '短线偏空', deep_read_reason: '涉及巨鲸', deep_review_reason: '值得深评', reading_verdict: '读数对得上' },
    lists: { entity: ['某交易所', '巨鲸'], market: ['BTC', 'ETH'] },
    numbers: { magnitude: 4 },
    booleans: { systemic: true, sensitivity_check: false, deep_read: true, reading_contradiction: false, deep_review_transfer: true },
    sensitivity: 'high' as const,
    judgedAt: '2026-12-13T01:00:00.000Z',
    failed: []
  }

  it('有素材：单值/多值/数字/布尔各自归位，多值仍是数组，不带内部标识', async () => {
    const out = await handleGetNewsMaterial({ itemId: 'item-1' }, { ...deps, newsMaterials: () => ({ kind: 'materials', materials }) } as never) as Record<string, unknown>
    expect(out.state).toBe('available')
    expect(out.itemId).toBe('item-1')
    expect(out.judgedAt).toBe('2026-12-13T01:00:00.000Z')
    const material = out.material as Record<string, unknown>
    expect(material.eventKind).toBe('大额转账')
    expect(material.entities).toEqual(['某交易所', '巨鲸'])
    expect(material.markets).toEqual(['BTC', 'ETH'])
    expect(material.magnitude).toBe(4)
    expect(material.systemic).toBe(true)
    expect(material.sensitivity).toBe('high')
    expect(material.worthDeepRead).toBe(true)
    expect(material.readings).toEqual({ verdict: '读数对得上', contradiction: false })
    // 内部标识一个都不许带（runId / eventGroupId / storyKey / 版本号）。
    const json = JSON.stringify(out)
    for (const token of ['runId', 'eventGroupId', 'storyKey', 'schemaVersion']) expect(json).not.toContain(token)
  })

  it('没有这条素材：state=unavailable + 明确一句，不返回空对象、不猜、不回落', async () => {
    const out = await handleGetNewsMaterial({ itemId: 'item-missing' }, { ...deps, newsMaterials: () => ({ kind: 'empty' }) } as never) as Record<string, unknown>
    expect(out.state).toBe('unavailable')
    expect(out.reason).toBe('material-not-found')
    expect(out.message).toBe('没有这条素材')
    expect(out.material).toBeUndefined()
  })

  it('素材库读不到：说「读不到素材库」而**不是**「没有这条素材」', async () => {
    const out = await handleGetNewsMaterial({ itemId: 'item-1' }, { ...deps, newsMaterials: () => ({ kind: 'unreadable', reason: 'disk I/O error' }) } as never) as Record<string, unknown>
    expect(out.state).toBe('unavailable')
    expect(out.reason).toBe('material-unreadable')
    expect(out.message).toBe('读不到素材库：disk I/O error')
    expect(out.message).not.toBe('没有这条素材')
  })

  it('无 id 命中：按标题+发布时间定位到同一条，取到的是那条的素材', async () => {
    injectModule({ newsSentiment: { store: { findItemIdByTitle: vi.fn(() => 'item-9') } } } as never)
    const out = await handleGetNewsMaterial(
      { title: 'U.S. $10.8 Trillion Retirement Market May Open to Crypto', publishedAt: '2026-12-13T14:20:06.000Z' },
      { ...deps, newsMaterials: () => ({ kind: 'materials', materials }) } as never
    ) as Record<string, unknown>
    expect(out.state).toBe('available')
    expect(out.itemId).toBe('item-9')
  })

  it('无 id 找不到：明确回「找不到这条素材」，绝不回落别的新闻', async () => {
    injectModule({ newsSentiment: { store: { findItemIdByTitle: vi.fn(() => undefined) } } } as never)
    const out = await handleGetNewsMaterial(
      { title: '一条不存在的标题', publishedAt: '2026-12-13T14:20:06.000Z' },
      { ...deps, newsMaterials: () => ({ kind: 'materials', materials }) } as never
    ) as Record<string, unknown>
    expect(out.state).toBe('unavailable')
    expect(out.reason).toBe('item-not-found')
    expect(out.message).toBe('找不到这条素材')
    expect(out.material).toBeUndefined()
  })

  it('既没 itemId 也没标题+发布时间：说清该怎么调，不是「没有」', async () => {
    const out = await handleGetNewsMaterial({}, { newsMaterials: () => ({ kind: 'materials', materials }) } as never) as Record<string, unknown>
    expect(out.state).toBe('unavailable')
    expect(out.reason).toBe('input-required')
    expect(out.message).toBe('请给出 itemId，或标题加发布时间')
  })
})
