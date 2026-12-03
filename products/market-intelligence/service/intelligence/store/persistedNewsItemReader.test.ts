import { describe, expect, it, vi } from 'vitest'

import type { IntelligenceItem } from '../schema/intelligenceRecord'
import { createPersistedNewsItemReader } from './persistedNewsItemReader'

/**
 * 按 itemId 读**持久化的完整条目**（架构师 2026-12-02 审的落点）。
 *
 * 为什么要有它：手动按条解读原来按 `pipeline.listItems()`（内存 Map）取条目，界面读的是库。
 * 重启后没被重新采集的新闻，库里在、内存里没有 → 条目找不到 → 建组失败 → 读者看到
 * 「这条新闻的引用建不出来」。内存 Map 只能当缓存，不进判据。
 *
 * 三条判据：
 * 1. 快照里读到的条目字段集与 `IntelligenceItem` 相同（`sourceTrust` / `severityHint` /
 *    `processingLabelsJson` / `detectedAt` / `summary` 一个不许少）——拿界面裁剪过的视图喂进
 *    `resolveChange` 不会报错，只会静默降级。
 * 2. 35 MB 快照不能一条一读：索引只建一次。
 * 3. 标题优先用条目自己的；条目没标题时用落库标题；两者都没有 → `title-not-recorded`，
 *    不拼一个空标题（「缺少」与「读不到」是两种状态）。
 */
const item: IntelligenceItem = {
  itemId: 'item-binance-square-news:394881639409663',
  primaryRawRecordId: 'raw-1',
  canonicalDedupeKey: 'binance-square-news:394881639409663',
  sourceId: 'binance-square-news',
  eventType: 'announcement',
  title: 'Binance lists a new stablecoin pair',
  summary: 'Binance announced a new USDC pair.',
  url: 'https://example.invalid/news/1',
  sourceCategory: 'exchange',
  sourceTrust: 'high',
  publishedAt: '2026-12-02T01:33:59.000Z',
  detectedAt: '2026-12-02T01:34:20.000Z',
  severityHint: 'warning',
  processingLabelsJson: '{"dataDomain":"crypto-market"}',
  timelineStatus: 'new',
  normalizerVersion: 'v1'
}

function snapshotOf(items: readonly IntelligenceItem[]) {
  return { items: [...items], clusters: [], revisions: [], assessments: [], sentimentSignals: [], sentimentAggregates: [], metricEvents: [], impacts: [] } as never
}

describe('persistedNewsItemReader', () => {
  it('reads a full item that only exists in the persisted snapshot', () => {
    const reader = createPersistedNewsItemReader({ readSnapshot: () => snapshotOf([item]) })
    const read = reader.read(item.itemId)
    expect(read.state).toBe('found')
    if (read.state !== 'found') return
    // 字段集与库内行逐字段相等：少一项宁可报错，也不许降级成「看起来正常」的 change。
    expect(read.item).toMatchObject({
      sourceTrust: 'high',
      severityHint: 'warning',
      processingLabelsJson: '{"dataDomain":"crypto-market"}',
      detectedAt: '2026-12-02T01:34:20.000Z',
      summary: 'Binance announced a new USDC pair.',
      title: 'Binance lists a new stablecoin pair'
    })
  })

  it('builds the index once for many reads', () => {
    const readSnapshot = vi.fn(() => snapshotOf([item]))
    const reader = createPersistedNewsItemReader({ readSnapshot })
    reader.read(item.itemId)
    reader.read(item.itemId)
    reader.read('item-missing')
    expect(readSnapshot).toHaveBeenCalledTimes(1)
    expect(reader.indexedCount()).toBe(1)
  })

  it('falls back to the stored title when the snapshot item has none', () => {
    const reader = createPersistedNewsItemReader({
      readSnapshot: () => snapshotOf([{ ...item, title: '   ' }]),
      readStoredTitle: (itemId) => itemId === item.itemId ? '落库的标题' : undefined
    })
    const read = reader.read(item.itemId)
    expect(read.state).toBe('found')
    expect(read.state === 'found' ? read.item.title : undefined).toBe('落库的标题')
  })

  it('reports "title not recorded" instead of inventing an empty headline', () => {
    const reader = createPersistedNewsItemReader({ readSnapshot: () => snapshotOf([{ ...item, title: '' }]) })
    expect(reader.read(item.itemId).state).toBe('title-not-recorded')
  })

  it('reports an unknown id as not found', () => {
    const reader = createPersistedNewsItemReader({ readSnapshot: () => snapshotOf([item]) })
    expect(reader.read('item-rss:guid:missing')).toEqual({ state: 'not-found' })
  })

  it('rebuilds when the snapshot version changes, so freshly collected news is not "missing"', () => {
    let version = 'mtime-1'
    let items: IntelligenceItem[] = [item]
    const reader = createPersistedNewsItemReader({
      readSnapshot: () => snapshotOf(items),
      snapshotVersion: () => version
    })
    expect(reader.read('item-fresh').state).toBe('not-found')
    // 采到新条目、快照重写：版本变了就必须看见它，否则手动解读又回到「引用建不出来」。
    items = [{ ...item, itemId: 'item-fresh' }]
    version = 'mtime-2'
    expect(reader.read('item-fresh').state).toBe('found')
  })

  it('rebuilds the index after invalidate', () => {
    let items: IntelligenceItem[] = [item]
    const reader = createPersistedNewsItemReader({ readSnapshot: () => snapshotOf(items) })
    expect(reader.read('item-new').state).toBe('not-found')
    items = [{ ...item, itemId: 'item-new' }]
    reader.invalidate()
    expect(reader.read('item-new').state).toBe('found')
  })
})
