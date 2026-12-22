import { describe, expect, it } from 'vitest'

import { isDefillamaStablecoinRetiredPath, rssPollerAdapter } from '@capabilities/data-sources'
import { sourceCatalogEntries } from '@capabilities/generated/sourceRegistry'

import { getIntelligenceAdapter, listIntelligenceAdapters } from './adapterRegistry'

type AdapterSourceEntry = Readonly<{
  sourceId: string
  adapterType: string
  executionMode: string
  collectionOwner: string
  readiness?: string
}>

/**
 * 已声明为「走适配器轮询」的源必须真的能找到适配器：缺一条就是采集跑到 `No adapter registered`
 * 整轮失败（2026-12-22：6 个新闻 RSS 源因 `supportedSourceIds` 没跟上而全败）。
 *
 * 排除项只有两类，且是机制不是白名单：
 * - `planned`/`retired` 尚未上线；
 * - 退役的 `defillama-stablecoins` 走资金条件专用采集路径（`isDefillamaStablecoinRetiredPath`）。
 */
function adapterPolledSources(): readonly AdapterSourceEntry[] {
  return (sourceCatalogEntries as readonly AdapterSourceEntry[]).filter((entry) =>
    entry.executionMode === 'polling'
    && entry.collectionOwner === 'adapter'
    && entry.readiness !== 'planned'
    && entry.readiness !== 'retired'
    && !isDefillamaStablecoinRetiredPath(entry.sourceId))
}

describe('source registry × intelligence adapters coverage', () => {
  it('every declared adapter-polled source resolves to an adapter', () => {
    const missing = adapterPolledSources()
      .filter((entry) => getIntelligenceAdapter(entry.sourceId) === undefined)
      .map((entry) => `${entry.sourceId} (${entry.adapterType})`)
    expect(missing).toEqual([])
  })

  it('every declared rss-poller source is covered by the RSS adapter', () => {
    const rssSources = adapterPolledSources()
      .filter((entry) => entry.adapterType === 'rss-poller')
      .map((entry) => entry.sourceId)
    expect(rssSources.length).toBeGreaterThan(0)
    expect(rssSources.filter((sourceId) => !rssPollerAdapter.supportedSourceIds.includes(sourceId))).toEqual([])
  })

  it('lists adapters once and never claims a source id twice', () => {
    const adapters = listIntelligenceAdapters()
    const seen = new Map<string, string>()
    for (const adapter of adapters) {
      for (const sourceId of adapter.supportedSourceIds) {
        const previous = seen.get(sourceId)
        expect(previous, `${sourceId} claimed by both ${previous ?? ''} and ${adapter.adapterType}`).toBeUndefined()
        seen.set(sourceId, adapter.adapterType)
      }
    }
  })
})
