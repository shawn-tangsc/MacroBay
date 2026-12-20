import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { JobRuntime } from '@platform/jobs'

import { guardProductToolOutput } from '@platform/ai/product-tools/sensitiveDataGuard'
import {

  handleGetNewsMaterial,
  handleGetNewsSentimentItem,
  handleQueryMacroCalendar,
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

describe('handleQueryMacroCalendar', () => {
  it('returns both calendars and a merged, source-tagged timeline', async () => {
    injectModule(moduleWith({
      official: {
        state: 'available',
        events: [{ eventKey: 'official-cpi', title: 'CPI', scheduledAt: '2026-10-14T12:30:00.000Z', scheduledDate: '2026-10-14' }]
      },
      market: {
        state: 'available',
        events: [{ eventKey: 'market-fomc', title: 'FOMC', scheduledAt: '2026-10-28T18:00:00.000Z', importance: 'high', countryName: '美国' }]
      }
    }) as never)

    const result = await handleQueryMacroCalendar({ month: '2026-10', asOf: '2026-10-28T06:50:04.794Z' }, deps) as never as {
      state: string
      official: { eventCount: number }
      market: { eventCount: number; state: string }
      events: Array<{ source: string; eventKey: string }>
      caveats: string[]
    }

    expect(result.state).toBe('available')
    expect(result.official.eventCount).toBe(1)
    expect(result.market.eventCount).toBe(1)
    expect(result.events.map((event) => [event.source, event.eventKey])).toEqual([
      ['official', 'official-cpi'],
      ['market', 'market-fomc']
    ])
    expect(result.caveats).toEqual([])
    // The real handler output goes through this guard before the platform sees it; a Promise or
    // other non-JSON value (a missing await) would fail here.
    expect(() => guardProductToolOutput(result)).not.toThrow()
  })

  it('gives the agent the same surprise verdict and magnitude the surfaces use', async () => {
    injectModule(moduleWith({
      official: {
        state: 'available',
        events: [{
          eventKey: 'official-cpi', title: 'CPI', scheduledAt: '2026-10-14T12:30:00.000Z', scheduledDate: '2026-10-14',
          actual: { displayValue: '3.4%' }, consensus: null
        }]
      },
      market: {
        state: 'available',
        events: [{
          eventKey: 'market-payrolls', title: 'Nonfarm payrolls', scheduledAt: '2026-10-14T13:30:00.000Z',
          providerActual: { displayValue: '165' }, providerPrevious: { displayValue: '150' }, consensus: { displayValue: '150' }
        }]
      }
    }) as never)

    const result = await handleQueryMacroCalendar({ month: '2026-10', asOf: '2026-10-14T14:00:00.000Z' }, deps) as never as {
      events: Array<Record<string, unknown>>
    }
    const official = result.events.find(event => event.eventKey === 'official-cpi')!
    const market = result.events.find(event => event.eventKey === 'market-payrolls')!

    // The official route never carries a consensus; the reason says which side is missing.
    expect(official).toMatchObject({ actual: '3.4%', surprise: 'consensus-unavailable', surpriseReason: 'missing-consensus' })
    expect(official.surpriseValue).toBeUndefined()

    // The market route used to drop providerActual/providerPrevious entirely; now the same contract
    // the card and facts read answers with a direction and a displayable magnitude.
    expect(market).toMatchObject({
      actual: '165', previous: '150', consensus: '150', surprise: 'beat',
      surpriseUnit: 'relative-percent'
    })
    expect(market.surpriseReason).toBeUndefined()
    expect(Number(market.surpriseValue)).toBeCloseTo(10, 10)
  })

  it('keeps the official calendar when the market side is unavailable', async () => {
    injectModule(moduleWith({
      official: { state: 'available', events: [{ eventKey: 'official-cpi', title: 'CPI', scheduledAt: '2026-10-14T12:30:00.000Z' }] },
      marketThrows: true
    }) as never)

    const result = await handleQueryMacroCalendar({ month: '2026-10', asOf: '2026-10-28T06:50:04.794Z' }, deps) as never as {
      state: string
      market: { state: string }
      events: unknown[]
      caveats: string[]
    }

    expect(result.state).toBe('available')
    expect(result.market.state).toBe('unavailable')
    expect(result.events).toHaveLength(1)
    expect(result.caveats).toContain('market-calendar-unavailable')
  })

  it('follows every market page so a later date is not hidden behind the first page', async () => {
    const pages = [
      { state: 'available', events: [{ eventKey: 'market-early', title: 'Early', scheduledAt: '2026-10-14T12:00:00.000Z' }], nextCursor: 'page-2' },
      { state: 'available', events: [{ eventKey: 'market-late', title: 'Late', scheduledAt: '2026-10-28T12:30:00.000Z' }] }
    ]
    const queryMarketCalendarMonth = vi.fn(() => pages.shift())
    injectModule({
      publicQueryService: {
        queryMacroEconomicCalendarMonth: vi.fn(async () => ({ state: 'available', events: [] })),
        queryMarketCalendarMonth
      },
      newsSentiment: {}
    } as never)

    const result = await handleQueryMacroCalendar({ month: '2026-10', asOf: '2026-10-28T07:08:50.417Z' }, deps) as never as {
      events: Array<{ eventKey: string }>
      market: { eventCount: number; pages: number }
    }

    expect(queryMarketCalendarMonth).toHaveBeenCalledTimes(2)
    expect(result.market).toMatchObject({ eventCount: 2, pages: 2 })
    expect(result.events.map((event) => event.eventKey)).toEqual(['market-early', 'market-late'])
  })

  it('does not push the caller output cap into the official query', async () => {
    const queryMacroEconomicCalendarMonth = vi.fn(async () => ({ state: 'available', events: [] }))
    injectModule({
      publicQueryService: {
        queryMacroEconomicCalendarMonth,
        queryMarketCalendarMonth: vi.fn(() => ({ state: 'available', events: [] }))
      },
      newsSentiment: {}
    } as never)

    await handleQueryMacroCalendar({ month: '2026-10', asOf: '2026-10-28T07:08:50.417Z', maxEvents: 5 }, deps)

    expect(queryMacroEconomicCalendarMonth).toHaveBeenCalledWith({ month: '2026-10', asOf: '2026-10-28T07:08:50.417Z' })
  })

  it('keeps a same-day date-only event inside a western-offset window', async () => {
    injectModule(moduleWith({
      official: {
        state: 'available',
        events: [{ eventKey: 'official-date-only', title: 'Date only', scheduledDate: '2026-10-28' }]
      }
    }) as never)

    const result = await handleQueryMacroCalendar({
      month: '2026-10',
      asOf: '2026-10-28T18:00:00.000Z',
      from: '2026-10-28T00:00:00.000-07:00',
      to: '2026-10-29T00:00:00.000-07:00'
    }, deps) as never as { events: Array<{ eventKey: string }> }

    expect(result.events.map((event) => event.eventKey)).toEqual(['official-date-only'])
  })

  it('keeps the events nearest the query instant when the month overflows the cap', async () => {
    injectModule(moduleWith({
      official: { state: 'available', events: [] },
      market: {
        state: 'available',
        events: [
          { eventKey: 'old', title: 'Old', scheduledAt: '2026-10-01T12:00:00.000Z' },
          { eventKey: 'middle', title: 'Middle', scheduledAt: '2026-10-15T12:00:00.000Z' },
          { eventKey: 'today', title: 'Today', scheduledAt: '2026-10-28T12:30:00.000Z' }
        ]
      }
    }) as never)

    const result = await handleQueryMacroCalendar({
      month: '2026-10',
      asOf: '2026-10-28T08:00:00.000Z',
      maxEvents: 2
    }, deps) as never as { events: Array<{ eventKey: string }>; truncated: boolean; totalEvents: number }

    expect(result.events.map((event) => event.eventKey)).toEqual(['middle', 'today'])
    expect(result.truncated).toBe(true)
    expect(result.totalEvents).toBe(3)
  })

  it('says unavailable when neither side answered, instead of pretending the month is empty', async () => {
    injectModule({
      publicQueryService: {
        queryMacroEconomicCalendarMonth: vi.fn(async () => ({ state: 'unavailable', failureCode: 'calendar-query-unavailable' })),
        queryMarketCalendarMonth: vi.fn(() => ({ state: 'unavailable', failureCode: 'query-unavailable' }))
      },
      newsSentiment: {}
    } as never)

    const result = await handleQueryMacroCalendar({ month: '2026-10', asOf: '2026-10-28T07:08:50.417Z' }, deps) as never as {
      state: string
      caveats: string[]
    }

    expect(result.state).toBe('unavailable')
    expect(result.caveats).toContain('official-calendar-unavailable')
    expect(result.caveats).toContain('market-calendar-unavailable')
    expect(result.caveats).not.toContain('official-calendar-empty')
    expect(result.caveats).not.toContain('market-calendar-empty')
  })

  it('keeps the pages it already read when a later market page fails', async () => {
    const queryMarketCalendarMonth = vi.fn()
      .mockReturnValueOnce({ state: 'available', events: [{ eventKey: 'market-early', title: 'Early', scheduledAt: '2026-10-14T12:00:00.000Z' }], nextCursor: 'page-2' })
      .mockReturnValueOnce({ state: 'unavailable', failureCode: 'query-unavailable' })
    injectModule({
      publicQueryService: {
        queryMacroEconomicCalendarMonth: vi.fn(async () => ({ state: 'unavailable', failureCode: 'calendar-query-unavailable' })),
        queryMarketCalendarMonth
      },
      newsSentiment: {}
    } as never)

    const result = await handleQueryMacroCalendar({ month: '2026-10', asOf: '2026-10-28T07:08:50.417Z' }, deps) as never as {
      state: string
      events: Array<{ eventKey: string }>
      caveats: string[]
    }

    expect(result.state).toBe('available')
    expect(result.events.map((event) => event.eventKey)).toEqual(['market-early'])
    expect(result.caveats).toContain('market-calendar-partial')
  })

  it('narrows to a date window when the caller asks about one day', async () => {
    injectModule(moduleWith({
      official: { state: 'available', events: [] },
      market: {
        state: 'available',
        events: [
          { eventKey: 'market-early', title: 'Early', scheduledAt: '2026-10-14T12:00:00.000Z' },
          { eventKey: 'market-today', title: 'Today', scheduledAt: '2026-10-28T12:30:00.000Z' }
        ]
      }
    }) as never)

    const result = await handleQueryMacroCalendar({
      month: '2026-10',
      asOf: '2026-10-28T07:08:50.417Z',
      from: '2026-10-28T00:00:00.000+08:00',
      to: '2026-10-29T00:00:00.000+08:00'
    }, deps) as never as { events: Array<{ eventKey: string }>; totalEvents: number }

    expect(result.events.map((event) => event.eventKey)).toEqual(['market-today'])
    expect(result.totalEvents).toBe(1)
  })

  it('says empty rather than unavailable when both sides answer with nothing', async () => {
    injectModule(moduleWith({}) as never)

    const result = await handleQueryMacroCalendar({ month: '2026-10', asOf: '2026-10-28T06:50:04.794Z' }, deps) as never as {
      state: string
      events: unknown[]
      caveats: string[]
    }

    expect(result.state).toBe('empty')
    expect(result.events).toEqual([])
    expect(result.caveats).toEqual(['official-calendar-empty', 'market-calendar-empty'])
  })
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
