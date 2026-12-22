import { describe, expect, it } from 'vitest'

import { resolveAnalysisTriggerNews } from './analysisTriggerNews'

/**
 * 舆情解读「对应哪条新闻」（用户 2026-12-02 连问三次）。
 *
 * 身份只在账本里：`change_hash` 是 story 键，`itemIdOfStoryKey` 能解析出条目 id。
 * 这一组钉三态分开——认得出 / 认不出 / 读不到，不许把「读不到」写成「没有」。
 */
const glassnode = 'story:2026-12-01:item-binance-square-news:394046130857814'
const ethereum = 'story:2026-12-02:item-binance-square-news:394365117923691'

describe('the news identity behind a news-sentiment run', () => {
  const deps = (changeHash: string | undefined, identity?: Parameters<typeof resolveAnalysisTriggerNews>[0] extends never ? never : unknown) => ({
    triggerOf: () => (changeHash === undefined ? undefined : { changeHash }),
    readNews: () => identity as never,
    sourceLabelOf: (sourceId: string) => (sourceId === 'binance-square-news' ? 'Binance Square' : sourceId)
  })

  it('resolves the item behind the run from its own ledger row', () => {
    const result = resolveAnalysisTriggerNews(deps(glassnode, {
      title: 'Glassnode said Bitcoin is testing the $54,000–$59,000 range',
      sourceId: 'binance-square-news',
      publishedAt: '2026-12-01T23:41:00.000Z',
      url: 'https://example.test/glassnode'
    }), { id: 'mi-ar-d911834f', moduleId: 'news-sentiment' })
    expect(result).toMatchObject({
      state: 'resolved',
      news: {
        itemId: 'item-binance-square-news:394046130857814',
        title: 'Glassnode said Bitcoin is testing the $54,000–$59,000 range',
        // 来源显示名，不是内部 id。
        sourceLabel: 'Binance Square',
        sourceId: 'binance-square-news',
        publishedAt: '2026-12-01T23:41:00.000Z'
      }
    })
  })

  it('falls back to the first line of the body and says the title was not read', () => {
    const result = resolveAnalysisTriggerNews(deps(ethereum, {
      bodyFirstLine: 'Ethereum Foundation researcher Justin Drake said Ethereum governance could declare...',
      sourceId: 'binance-square-news',
      publishedAt: '2026-12-02T02:57:00.000Z'
    }), { id: 'mi-ar-71e27477', moduleId: 'news-sentiment' })
    expect(result).toMatchObject({
      state: 'resolved',
      news: { itemId: 'item-binance-square-news:394365117923691', titleMissing: true }
    })
  })

  it('says "absent" — never guesses — when the ledger has no story key or the run is another line', () => {
    expect(resolveAnalysisTriggerNews(deps(undefined), { id: 'mi-ar-1', moduleId: 'news-sentiment' })).toEqual({ state: 'absent' })
    expect(resolveAnalysisTriggerNews(deps('not-a-story-key'), { id: 'mi-ar-1', moduleId: 'news-sentiment' })).toEqual({ state: 'absent' })
    // 别的模块不读账本：不是「认不出」，是这条线不需要。
    expect(resolveAnalysisTriggerNews(deps(glassnode, {}), { id: 'mi-ar-1', moduleId: 'market-state' })).toEqual({ state: 'absent' })
  })

  it('separates an unreadable ledger from "there is no identity"', () => {
    const result = resolveAnalysisTriggerNews({
      triggerOf: () => { throw new Error('ledger-unreadable') },
      readNews: () => undefined,
      sourceLabelOf: (id) => id
    }, { id: 'mi-ar-1', moduleId: 'news-sentiment' })
    expect(result).toEqual({ state: 'unreadable' })
  })
})
