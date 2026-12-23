import { describe, expect, it } from 'vitest'

import {
  createInMemoryProfileStorage,
  createRawRecordStore,
  createSourceProfileStore
} from '@capabilities/data-sources'
import { sourceCatalogReader, sourceItemReader } from '@capabilities/data-sources/browser'

import { createIntelligencePipeline } from '../../../tools/test-setup/intelligencePipelineTestSupport'
import { xBloggerRawRecordOf, type XBloggerPost } from './xBloggersParser'

describe('x-bloggers stays out of the intelligence/news pipeline', () => {
  it('normalizes raw records to ignored opinion material with no items and no downstream jobs', async () => {
    const post: XBloggerPost = {
      id: '2135842887430758596',
      handle: 'Cobie',
      postedAt: '2026-12-23T21:00:00.000Z',
      url: 'https://x.com/Cobie/status/2135842887430758596',
      text: 'An opinion post with an image',
      mediaCount: 1
    }
    const rawRecordStore = createRawRecordStore()
    const record = rawRecordStore.appendRawRecord(xBloggerRawRecordOf({
      config: { sourceId: 'x-bloggers' } as never,
      runId: 'run-1',
      post
    }))
    expect(record).toBeDefined()
    const profileStore = createSourceProfileStore(createInMemoryProfileStorage([
      {
        profileId: 'x-bloggers-profile',
        sourceId: 'x-bloggers',
        enabled: false,
        collectionPreset: 'balanced',
        scopePolicy: 'all',
        rawArchiveEnabled: true,
        retentionMode: 'balanced',
        autoReplayAfterParserUpgrade: true,
        updatedAt: '2026-12-24T00:00:00.000Z'
      }
    ]), sourceCatalogReader, sourceItemReader)
    const pipeline = createIntelligencePipeline({ profileStore, rawRecordStore })

    const result = await pipeline.normalizeRawRecords({ sourceId: 'x-bloggers' })
    expect(result.processedCount).toBe(0)
    expect(result.newItemIds).toEqual([])
    expect(result.queuedJobs).toEqual([])
    expect(pipeline.listItems().filter((item) => item.sourceId === 'x-bloggers')).toEqual([])
    const summary = rawRecordStore.listSafeSummaries().find((entry) => entry.rawRecordId === record!.rawRecordId)
    expect(summary?.processingState).toBe('ignored')
  })
})
