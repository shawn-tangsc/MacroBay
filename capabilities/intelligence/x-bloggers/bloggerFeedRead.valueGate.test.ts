import { describe, expect, it, vi } from 'vitest'

import { createRawRecordStore } from '@capabilities/data-sources'

import { bloggerPostKeyOf, contentSigOfText, type BloggerValueVerdictRecord } from '../contracts/bloggerValueVerdict'
import { judgeBloggerPostLeads } from '../analysis/monkeyLeadWiring'
import { createMonkeyLeadJudgmentStore } from '../store/monkeyLeadJudgmentStore'
import { createBloggerFeedReader } from './bloggerFeedRead'
import { xBloggerRawRecordOf, type XBloggerPost } from './xBloggersParser'

const NOW = '2026-12-24T05:00:00.000Z'

function post(id: string, text: string): XBloggerPost {
  return {
    id,
    handle: 'EmberCN',
    postedAt: '2026-12-23T21:00:00.000Z',
    url: `https://x.com/EmberCN/status/${id}`,
    text,
    mediaCount: 1
  }
}

function readerWith(posts: readonly XBloggerPost[], verdicts: readonly BloggerValueVerdictRecord[] | 'throw') {
  const store = createRawRecordStore()
  for (const entry of posts) {
    expect(store.appendRawRecord(xBloggerRawRecordOf({
      config: { sourceId: 'x-bloggers' } as never,
      runId: 'run-1',
      post: entry
    }))).toBeDefined()
  }
  return createBloggerFeedReader({
    rawRecordStore: store,
    resolveDefinition: () => ({
      sourceId: 'x-bloggers',
      adapterConfig: { accounts: [{ restId: '1' }], maxAgeDays: 7 },
      readiness: 'live'
    } as never),
    resolveProfile: async () => ({
      profileId: 'x-bloggers-profile',
      sourceId: 'x-bloggers',
      enabled: true,
      collectionPreset: 'balanced',
      scopePolicy: 'all',
      rawArchiveEnabled: true,
      retentionMode: 'balanced',
      autoReplayAfterParserUpgrade: true,
      updatedAt: NOW
    }),
    now: () => NOW,
    readValueVerdicts: () => {
      if (verdicts === 'throw') throw new Error('value-store-failed')
      return verdicts
    }
  })
}

describe('博主帖 feed 信息价值门槛（r55 §十二）', () => {
  it('只返回 keep 且 contentSig 一致的帖；drop/未判/签名不一致/legacy 无判定都不返回', async () => {
    const keep = post('keep', '有价值')
    const drop = post('drop', '推广')
    const unjudged = post('unjudged', '未判')
    const stale = post('stale', '内容已改')
    const verdicts: BloggerValueVerdictRecord[] = [
      { postKey: bloggerPostKeyOf('keep'), verdict: 'keep', contentSig: contentSigOfText(keep.text) },
      { postKey: bloggerPostKeyOf('drop'), verdict: 'drop', contentSig: contentSigOfText(drop.text) },
      { postKey: bloggerPostKeyOf('stale'), verdict: 'keep', contentSig: contentSigOfText('旧内容') }
    ]
    const read = readerWith([keep, drop, unjudged, stale], verdicts)
    const view = await read({})
    if (view.state !== 'available') throw new Error('expected available')
    expect(view.items.map((item) => item.id)).toEqual(['keep'])
  })

  it('价值库读取抛错：整个读口 unavailable（blogger-value-store-unavailable），绝不退成 empty', async () => {
    const read = readerWith([post('keep', '有价值')], 'throw')
    await expect(read({})).resolves.toMatchObject({
      state: 'unavailable', reason: 'blogger-value-store-unavailable'
    })
  })

  it('墨尾 lead 判定只看到 keep 帖（同一 feed 读口）', async () => {
    const keep = post('keep', '有价值')
    const drop = post('drop', '推广')
    const read = readerWith([keep, drop], [
      { postKey: bloggerPostKeyOf('keep'), verdict: 'keep', contentSig: contentSigOfText(keep.text) },
      { postKey: bloggerPostKeyOf('drop'), verdict: 'drop', contentSig: contentSigOfText(drop.text) }
    ])
    const feed = await read({})
    const ask = vi.fn(async () => ({ ok: true as const, text: 'affects=否' }))
    const handoffStore = { upsert: vi.fn() }
    const summary = await judgeBloggerPostLeads({
      feed,
      ask,
      store: createMonkeyLeadJudgmentStore(':memory:'),
      upsertHandoff: handoffStore.upsert as never,
      now: () => NOW
    })
    expect(summary).toEqual({ judged: 1, leads: 0, skipped: 0 })
    expect(ask).toHaveBeenCalledTimes(1)
  })
})
