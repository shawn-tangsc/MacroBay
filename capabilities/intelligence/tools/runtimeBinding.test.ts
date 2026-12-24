import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it, vi } from 'vitest'
import { createJobRuntime } from '@platform/jobs'

import { configureIntelligenceRuntime } from '../analysis/intelligenceRuntime'
import { intelligenceReadPorts } from '../public-query/intelligenceReadPorts'
import { createSquareHotTopicsStore, squareHotTopicsStoragePolicy } from '../square-hot-topics/squareHotTopicsStore'
import { createNewsMaterialStore } from '../store/newsMaterialStore'
import { createNewsSentimentSqliteStore } from '../news-sentiment/newsSentimentStore'
import { handleGetSourceHealthTool, handleQueryRelatedEventsTool } from './intelligenceQueryTools'
import { handleGetNewsMaterial, handleQueryNewsSentiment } from './newsTools'
import {
  handleGetOperationsHealthTool,
  handleGetTranslationStatusTool,
  handleListIntelligenceSourcesTool
} from './intelligenceSourceOpsTools'
import {
  handleGetDailyPulseTool,
  handleGetIntelligenceTimelineTool,
  handleGetLatestConclusionTool
} from './intelligenceReadTools'

const AS_OF = '2026-12-21T00:00:00.000Z'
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

describe('intelligence tool runtime binding', () => {
  it('binds query and news tools from the self runtime built by configureIntelligenceRuntime', async () => {
    dir = mkdtempSync(join(tmpdir(), 'intelligence-tool-runtime-'))
    const dataDir = dir
    jobRuntime = createJobRuntime()
    configureIntelligenceRuntime({
      productId: 'test-product',
      dataDir: dir,
      now: () => AS_OF,
      newId: () => 'id-1',
      jobRuntime,
      workerRuntime: {},
      eventBusRuntime: {},
      ipc: { register: vi.fn(), emit: vi.fn() },
      notifications: { submit: vi.fn(), resolvePushChannels: vi.fn() },
      platformFetch: vi.fn(async () => new Response('{}')),
      structuredModelInvocation: { invoke: vi.fn(async () => ({})) },
      analysisRepository: {
        listConclusions: () => [],
        getSummary: () => undefined,
        predictionsOfConclusion: () => []
      },
      readPorts: { get: () => undefined },
      getAppLanguage: async () => 'zh-CN',
      getTimeZone: () => 'UTC',
      getProviderState: async () => ({}),
      getNetworkSettings: async () => ({}),
      createPlatformWebSocket: () => (class {} as never)
    } as never)

    await expect(handleQueryRelatedEventsTool({ asOf: AS_OF })).resolves.toMatchObject({ asOf: AS_OF })
    await expect(handleGetSourceHealthTool({ asOf: AS_OF })).resolves.toMatchObject({ asOf: AS_OF })

    const news = await handleQueryNewsSentiment({ asOf: AS_OF, window: '24h' }) as Record<string, unknown>
    expect(news.caveats).not.toContain('news-sentiment-unavailable')

    await expect(handleGetNewsMaterial({ itemId: 'missing-item' })).resolves.toMatchObject({
      state: 'unavailable',
      reason: 'material-not-found'
    })
    await expect(handleGetNewsMaterial({ title: 'missing-title', publishedAt: AS_OF })).resolves.toMatchObject({
      state: 'unavailable',
      reason: 'item-not-found'
    })

    // 源运维 / 翻译状态 4 条工具：getDetail 走自建 sourcesService，翻译状态走自建 translationService。
    await expect(handleListIntelligenceSourcesTool({})).resolves.toBeDefined()
    await expect(handleGetOperationsHealthTool({})).resolves.toBeDefined()
    await expect(handleGetTranslationStatusTool({})).resolves.toBeDefined()

    // 情报读口 3 条工具：时间线走自建 service，最新结论走 AR 仓储，脉搏走跨能力读口。
    await expect(handleGetIntelligenceTimelineTool({ view: 'timeline', limit: 5 })).resolves.toBeDefined()
    await expect(handleGetLatestConclusionTool({ asOf: AS_OF })).resolves.toMatchObject({ state: 'empty', asOf: AS_OF })
    await expect(handleGetDailyPulseTool({ asOf: AS_OF })).resolves.toBeDefined()

    // 跨能力共享读口（event-watch / macro-research 经 ports.readPorts.get('intelligence') 取）：
    // 四项必须暴露且指向自建运行时持有的同一份实例，清理时不能被删掉。
    expect(intelligenceReadPorts.sourceProfileStore).toBeDefined()
    expect(intelligenceReadPorts.rawRecordStore).toBeDefined()
    expect(intelligenceReadPorts.fetchText).toBeTypeOf('function')
    expect(intelligenceReadPorts.listMetricEvents()).toEqual([])

    // 候选来源读口（§9.6）：worthy 现读晚绑定的热点库、博主帖走自建运行时读口；两读口同一 runtime。
    const candidateSource = intelligenceReadPorts.postCandidateSourceReadPort
    await expect(candidateSource.readWorthyTopics()).resolves.toEqual({ state: 'empty', cause: 'not-captured' })
    await expect(candidateSource.readBloggerPosts()).resolves.toMatchObject({ state: 'empty', cause: 'no-posts' })
    const hotStore = createSquareHotTopicsStore(join(dataDir, squareHotTopicsStoragePolicy.fileName))
    const capturedAt = new Date().toISOString()
    hotStore.replaceCapture({
      capturedAt,
      sourcePage: 'https://www.binance.com/en/square/trends',
      items: [
        { rank: 1, topicTag: '#Worthy', topicUrl: 'https://www.binance.com/en/square/hashtag/Worthy', discussingCount: 120 },
        { rank: 2, topicTag: '#Plain', topicUrl: 'https://www.binance.com/en/square/hashtag/Plain', discussingCount: 20 }
      ]
    })
    // 产品 §十九：worthy/当前榜读口只返回有市场信息（marketInfo===true）的话题。
    const worthInfo = { importance: 4, marketImpact: true, marketInfo: true }
    const plainInfo = { importance: 2, marketImpact: false, marketInfo: true }
    hotStore.applyTopicClassification({ slug: 'Worthy', classification: worthInfo, interpretedState: 'pending' })
    hotStore.applyTopicClassification({ slug: 'Plain', classification: plainInfo, interpretedState: 'none' })
    hotStore.applyTopicInterpretation({ slug: 'Worthy', interpretation: '三段解读', interpretedAt: capturedAt })
    hotStore.applyPatrolResult({ slug: 'Worthy', postWorthy: true, postReason: '值得发帖' })
    hotStore.applyTopicInterpretation({ slug: 'Plain', interpretation: '解读', interpretedAt: capturedAt })
    hotStore.applyPatrolResult({ slug: 'Plain', postWorthy: false })
    await expect(candidateSource.readWorthyTopics()).resolves.toEqual({
      state: 'available',
      capturedAt,
      stale: false,
      items: [{
        slug: 'Worthy',
        topicTag: '#Worthy',
        topicUrl: 'https://www.binance.com/en/square/hashtag/Worthy',
        rank: 1,
        seenCount: 1,
        firstSeenAt: capturedAt,
        lastSeenAt: capturedAt,
        newlyListed: true,
        rising: true,
        discussingCount: 120,
        importance: 4,
        interpretation: '三段解读',
        postReason: '值得发帖',
        interpretedAt: capturedAt
      }]
    })
    // 当前榜读口（§9.11）：有市场信息的话题（含非 worthy）+ 势能，不带 interpretation 全文；同一份 store。
    const board = await candidateSource.readHotTopicBoard()
    expect(board).toMatchObject({
      state: 'available',
      capturedAt,
      stale: false,
      items: [
        {
          slug: 'Worthy',
          rank: 1,
          seenCount: 1,
          newlyListed: true,
          rising: true,
          discussingCount: 120,
          importance: 4,
          postWorthy: true,
          postReason: '值得发帖',
          interpretedAt: capturedAt
        },
        {
          slug: 'Plain',
          rank: 2,
          seenCount: 1,
          newlyListed: true,
          rising: true,
          discussingCount: 20,
          importance: 2,
          postWorthy: false
        }
      ]
    })
    if (board.state !== 'available') throw new Error('expected available')
    expect('interpretation' in board.items[0]!).toBe(false)

    // 新闻素材列表读口（§9.7）：判读行进、窗口按发布时间、confirmation 原值带出；真库写入可再读回。
    const materialStore = createNewsMaterialStore(join(dataDir, 'intelligence-news-material.sqlite'))
    const publishedAt = new Date(Date.parse(capturedAt) - 3_600_000).toISOString()
    materialStore.append([
      { itemId: 'item-feed', field: 'title', source: 'scoring', textValue: 'Original title', at: capturedAt },
      { itemId: 'item-feed', field: 'title_zh', source: 'scoring', textValue: '中文标题', at: capturedAt },
      { itemId: 'item-feed', field: 'fact_text', source: 'scoring', textValue: '事实句', at: capturedAt },
      { itemId: 'item-feed', field: 'interpretation_fact', source: 'interpretation', textValue: '判读句', at: capturedAt },
      { itemId: 'item-feed', field: 'confirmation', source: 'interpretation', textValue: 'official', at: capturedAt }
    ])
    const sentimentStore = createNewsSentimentSqliteStore(join(dataDir, 'intelligence-news-sentiment.sqlite'))
    sentimentStore.upsertSentiment({
      itemId: 'item-feed',
      sourceId: 'coindesk-rss',
      publishedAt,
      scoredAt: capturedAt,
      polarity: 'neutral',
      confidence: 60,
      symbols: [],
      reasonCode: 'news.general.v1',
      caveats: [],
      engine: 'model',
      title: 'Original title',
      titleZh: '中文标题',
      storyKey: 'story:2026-12-24:item-feed'
    } as never)
    sentimentStore.upsertDocument({
      itemId: 'item-feed',
      sourceId: 'coindesk-rss',
      url: 'https://example.com/feed',
      fetchedAt: capturedAt,
      bodyChars: 10,
      state: 'available'
    } as never)
    const feed = await candidateSource.readNewsMaterials({
      since: new Date(Date.parse(capturedAt) - 24 * 3_600_000).toISOString()
    })
    expect(feed).toMatchObject({
      state: 'available',
      items: [{
        itemId: 'item-feed',
        title: '中文标题',
        text: '事实句',
        url: 'https://example.com/feed',
        sourceId: 'coindesk-rss',
        confirmation: 'official',
        judgedAt: capturedAt,
        publishedAt,
        storyKey: 'story:2026-12-24:item-feed',
        eventKey: 'monkey:story:2026-12-24:item-feed'
      }]
    })
  })
})
