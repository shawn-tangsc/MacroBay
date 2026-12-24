import { describe, expect, it } from 'vitest'

import {
  NEWS_HISTORY_BACKGROUND_HEADING,
  buildNewsHistoryIndex,
  createNewsHistoryBm25Lookup,
  newsHistoryBackgroundBlock,
  normalizeNewsHistoryUrl,
  searchNewsHistory,
  tokenizeNewsText,
  type NewsHistoryDoc
} from './newsHistoryBm25'

const NOW = '2026-12-25T02:00:00.000Z'

function doc(overrides: Partial<NewsHistoryDoc> & { itemId: string }): NewsHistoryDoc {
  return {
    publishedAt: '2026-12-24T10:00:00.000Z',
    title: '历史新闻',
    ...overrides
  }
}

describe('tokenizeNewsText：英文词 + 中文双字切词', () => {
  it('中文按双字切词，英文按词小写，无新依赖', () => {
    expect(tokenizeNewsText('比特币现货 ETF 流入')).toEqual(expect.arrayContaining(['比特', '特币', '币现', '现货', 'etf', '流入']))
    expect(tokenizeNewsText('BTC')).toEqual(['btc'])
    expect(tokenizeNewsText('a b')).toHaveLength(0)
  })
})

describe('searchNewsHistory：BM25 过滤与打分', () => {
  const docs: NewsHistoryDoc[] = [
    doc({ itemId: 'old-1', title: '比特币现货 ETF 单日净流入创纪录', publishedAt: '2026-12-24T10:00:00.000Z' }),
    doc({ itemId: 'old-2', title: '美联储利率决议维持不变', publishedAt: '2026-12-24T12:00:00.000Z' }),
    doc({ itemId: 'old-3', title: '比特币现货 ETF 流入 4 亿美元', publishedAt: '2026-12-24T13:00:00.000Z', url: 'https://example.com/a?utm_source=x' }),
    doc({ itemId: 'future', title: '比特币现货 ETF 明天的事', publishedAt: '2026-12-25T03:00:00.000Z' }),
    doc({ itemId: 'expired', title: '比特币现货 ETF 很久以前', publishedAt: '2026-12-01T00:00:00.000Z' }),
    doc({ itemId: 'current', title: '比特币现货 ETF 当前条目', publishedAt: '2026-12-24T15:00:00.000Z' })
  ]
  const index = buildNewsHistoryIndex(docs)

  it('只返回更早且保留期内的历史；命中中文双字词；按相关度与时间取 top-k', () => {
    const hits = searchNewsHistory(index, {
      text: '比特币现货 ETF 流入',
      beforeIso: NOW,
      excludeItemId: 'current',
      excludeUrl: 'https://example.com/a?utm_medium=y',
      k: 3
    })
    expect(hits.length).toBeLessThanOrEqual(3)
    expect(hits.map((hit) => hit.itemId)).not.toContain('future')
    expect(hits.map((hit) => hit.itemId)).not.toContain('expired')
    expect(hits.map((hit) => hit.itemId)).not.toContain('current')
    expect(hits.map((hit) => hit.itemId)).not.toContain('old-3') // 归一化 URL 相同，排除当前文章
    expect(hits[0]?.itemId).toBe('old-1')
    expect(hits.every((hit) => Date.parse(hit.publishedAt) < Date.parse(NOW))).toBe(true)
  })

  it('空档案/空查询/无命中 → 空数组（无结果不注背景）', () => {
    expect(searchNewsHistory(buildNewsHistoryIndex([]), { text: '比特币', beforeIso: NOW })).toEqual([])
    expect(searchNewsHistory(index, { text: '', beforeIso: NOW })).toEqual([])
    expect(searchNewsHistory(index, { text: '完全不相干的词', beforeIso: NOW })).toEqual([])
    expect(newsHistoryBackgroundBlock([])).toBeUndefined()
  })

  it('默认 top-k = 3；命中拼成背景区块（标明只作背景、禁止引用数字）', () => {
    const many: NewsHistoryDoc[] = Array.from({ length: 6 }, (_, index) =>
      doc({ itemId: `btc-${index}`, title: `比特币 ETF 流入 第${index}条`, publishedAt: `2026-12-24T0${index}:00:00.000Z` })
    )
    const hits = searchNewsHistory(buildNewsHistoryIndex(many), { text: '比特币 流入', beforeIso: NOW })
    expect(hits).toHaveLength(3)
    const block = newsHistoryBackgroundBlock(hits)!
    expect(block).toContain(NEWS_HISTORY_BACKGROUND_HEADING)
    expect(block).toContain('只作背景')
    expect(block).toContain('禁止引用其中的数字')
    expect(block).toContain('- 2026-12-24｜比特币 ETF 流入')
  })

  it('URL 归一化：去 hash/utm、主机小写、去尾斜杠', () => {
    expect(normalizeNewsHistoryUrl('https://EXAMPLE.com/news/?utm_source=x&id=1#top'))
      .toBe('https://example.com/news?id=1')
    expect(normalizeNewsHistoryUrl(undefined)).toBeUndefined()
  })

  it('read-only 投影读口：库不存在时返回空，不抛（默认与现状一致）', () => {
    const lookup = createNewsHistoryBm25Lookup({ dataDir: '/tmp/no-such-intelligence-dir-xyz' })
    expect(lookup({ text: '比特币', beforeIso: NOW })).toEqual([])
  })
})
