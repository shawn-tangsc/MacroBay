import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it, vi } from 'vitest'
import { createJobRuntime } from '@platform/jobs'

import { configureIntelligenceRuntime, configuredIntelligenceSelfRuntime } from '../analysis/intelligenceRuntime'
import { contentSigOfText } from '../contracts/bloggerValueVerdict'
import type { LeadHandoffWrite } from '../contracts/monkeyHandoff'
import { xBloggerRawRecordOf, type XBloggerPost } from '../x-bloggers/xBloggersParser'
import {
  createPostCandidateSourceReadPort,
  intelligenceReadPorts,
  queryMonkeyHandoffEvents,
  queryMonkeyHandoffLeads
} from './intelligenceReadPorts'

const NOW = '2026-12-25T00:00:00.000Z'
let dir: string | undefined
let jobRuntime: ReturnType<typeof createJobRuntime> | undefined

afterEach(() => {
  configureIntelligenceRuntime(undefined)
  jobRuntime?.stopAll()
  jobRuntime = undefined
  if (dir !== undefined) {
    rmSync(dir, { recursive: true, force: true })
    dir = undefined
  }
})

function configure(): void {
  dir = mkdtempSync(join(tmpdir(), 'intelligence-blogger-value-'))
  jobRuntime = createJobRuntime()
  configureIntelligenceRuntime({
    productId: 'test-product',
    dataDir: dir,
    now: () => NOW,
    newId: () => 'id-1',
    jobRuntime,
    workerRuntime: {},
    eventBusRuntime: {},
    ipc: { register: vi.fn(), emit: vi.fn() },
    notifications: { submit: vi.fn(), resolvePurgeChannels: vi.fn(), resolvePushChannels: vi.fn() },
    platformFetch: vi.fn(async () => new Response('{}')),
    structuredModelInvocation: { invoke: vi.fn(async () => ({})) },
    analysisRepository: { listConclusions: () => [], getSummary: () => undefined, predictionsOfConclusion: () => [] },
    readPorts: { get: () => undefined },
    getAppLanguage: async () => 'zh-CN',
    getTimeZone: () => 'UTC',
    getProviderState: async () => ({}),
    getNetworkSettings: async () => ({}),
    createPlatformWebSocket: () => (class {} as never)
  } as never)
}

function post(id: string, text: string): XBloggerPost {
  return {
    id,
    handle: 'EmberCN',
    postedAt: '2026-12-24T21:00:00.000Z',
    url: `https://x.com/EmberCN/status/${id}`,
    text,
    mediaCount: 1
  }
}

function leadWrite(handoffId: string, sourceKind: 'news' | 'hot-topic' | 'x-post'): LeadHandoffWrite {
  return {
    handoffId,
    handoffKind: 'lead',
    sourceKind,
    sourceRef: sourceKind === 'x-post'
      ? { handle: '@EmberCN', postId: handoffId.slice('x-post:'.length), postedAt: '2026-12-24T21:00:00.000Z' }
      : sourceKind === 'news'
        ? { itemId: handoffId, title: 'News lead' }
        : { topicTag: '#Fed', rank: 1, capturedAt: '2026-12-24T21:00:00.000Z' },
    title: handoffId,
    reason: '可能影响价格交易',
    firstSeenAt: '2026-12-24T21:00:00.000Z',
    dataCutoff: '2026-12-24T21:00:00.000Z',
    affectedInstruments: [],
    ...(sourceKind === 'x-post' ? { fact: '原帖正文' } : {})
  }
}

describe('辰龙 lead 读口（用户 2026-12-25 纠正：只收舆情新闻 lead）与巳蛇状态读口', () => {
  it('queryMonkeyHandoffLeads 只返回 sourceKind=news 的 lead；hot-topic/x-post 一律不返回；先过滤再分页不截断', async () => {
    configure()
    const self = configuredIntelligenceSelfRuntime()!
    const keepPost = post('keep', '有价值')
    const dropPost = post('drop', '推广')
    for (const entry of [keepPost, dropPost]) {
      self.rawRecordStore.appendRawRecord(xBloggerRawRecordOf({
        config: { sourceId: 'x-bloggers' } as never, runId: 'run-1', post: entry
      }))
    }
    // 即使 x-post 帖已判 keep，也不进辰龙（辰龙只收 news）。
    self.bloggerValueStore!.recordVerdict({
      postKey: 'x-post:keep', postId: 'keep', verdict: 'keep', contentSig: contentSigOfText(keepPost.text),
      judgedAt: NOW, cleanupState: 'none', now: NOW
    })
    self.bloggerValueStore!.recordVerdict({
      postKey: 'x-post:drop', postId: 'drop', verdict: 'drop', contentSig: contentSigOfText(dropPost.text),
      judgedAt: NOW, cleanupState: 'done', now: NOW
    })
    self.monkeyHandoffStore!.upsert(leadWrite('news-1', 'news'))
    self.monkeyHandoffStore!.upsert(leadWrite('hot:fed', 'hot-topic'))
    self.monkeyHandoffStore!.upsert(leadWrite('x-post:keep', 'x-post'))
    self.monkeyHandoffStore!.upsert(leadWrite('news-2', 'news'))
    self.monkeyHandoffStore!.upsert(leadWrite('x-post:drop', 'x-post'))

    const all = await queryMonkeyHandoffLeads()
    expect(all.items.map((item) => item.handoffId).sort()).toEqual(['news-1', 'news-2'])
    for (const item of all.items) {
      if (item.handoffKind !== 'lead') throw new Error('expected lead')
      expect(item.sourceKind).toBe('news')
    }

    // 先过滤再分页：limit 1 两页拿全两条 news，不被 hot/x-post 占页或截断。
    const first = await queryMonkeyHandoffLeads({ limit: 1 })
    expect(first.items.map((item) => item.handoffId)).toEqual(['news-1'])
    expect(first.nextCursor).toBeDefined()
    const second = await queryMonkeyHandoffLeads({ limit: 1, cursor: first.nextCursor })
    expect(second.items.map((item) => item.handoffId)).toEqual(['news-2'])
    expect(second.nextCursor).toBeUndefined()
  })

  it('event 交接与 queryMonkeyHandoffEvents 不受影响', async () => {
    configure()
    const self = configuredIntelligenceSelfRuntime()!
    self.monkeyHandoffStore!.upsert({
      handoffId: 'story-1',
      handoffKind: 'event',
      messageId: 'item-1',
      title: 'Binance lists new perpetual contract',
      type: 'corporate-action',
      confirmation: 'official',
      confirmedAt: NOW,
      firstSeenAt: NOW,
      dataCutoff: NOW,
      magnitude: 'high',
      sensitivity: 'high',
      affectedInstruments: [],
      sources: [{ name: 'CoinDesk', sourceId: 'coindesk-rss' }],
      gaps: [],
      handoffDecision: 'handoff'
    })
    const events = await queryMonkeyHandoffEvents()
    expect(events.items.map((item) => item.handoffId)).toEqual(['story-1'])
    // lead 读口不会把 event 当 lead 返回。
    expect((await queryMonkeyHandoffLeads()).items).toEqual([])
  })

  it('readBloggerPostValueStates：available 返回 ref→keep|drop|unjudged；未接/读失败返回 unavailable', async () => {
    configure()
    const self = configuredIntelligenceSelfRuntime()!
    self.bloggerValueStore!.recordVerdict({
      postKey: 'x-post:keep', postId: 'keep', verdict: 'keep', contentSig: 's',
      judgedAt: NOW, cleanupState: 'none', now: NOW
    })
    self.bloggerValueStore!.recordVerdict({
      postKey: 'x-post:drop', postId: 'drop', verdict: 'drop', contentSig: 's',
      judgedAt: NOW, cleanupState: 'done', now: NOW
    })
    const result = await intelligenceReadPorts.postCandidateSourceReadPort.readBloggerPostValueStates([
      'x-post:keep', 'x-post:drop', 'x-post:unjudged'
    ])
    expect(result).toMatchObject({
      state: 'available',
      values: { 'x-post:keep': 'keep', 'x-post:drop': 'drop', 'x-post:unjudged': 'unjudged' }
    })
    if (result.state !== 'available') throw new Error('expected available')
    expect(result.asOf).toBeTypeOf('string')

    const unwired = createPostCandidateSourceReadPort({
      readWorthyTopics: () => ({ state: 'empty', cause: 'no-worthy' })
    })
    await expect(unwired.readBloggerPostValueStates(['x-post:keep'])).resolves.toEqual({
      state: 'unavailable', reason: 'blogger-value-store-unavailable'
    })

    configureIntelligenceRuntime(undefined)
    await expect(intelligenceReadPorts.postCandidateSourceReadPort.readBloggerPostValueStates(['x-post:keep']))
      .resolves.toEqual({ state: 'unavailable', reason: 'blogger-value-store-unavailable' })
  })
})
