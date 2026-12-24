import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it, vi } from 'vitest'
import { createJobRuntime } from '@platform/jobs'
import {
  createCapabilityQueryDispatch,
  resetCapabilityQuerySignalProducersForTests
} from '@platform/ai/analysis-run/query/capabilityQueryDispatch'

import { configuredIntelligenceSelfRuntime, configureIntelligenceRuntime } from '../analysis/intelligenceRuntime'
import { buildNewsSentimentRecord } from './newsSentimentRecordBuilder'
import {
  readNewsSentimentAutoAnalysis,
  resetNewsSentimentAnalysisTrigger,
  setNewsSentimentAnalysisPorts,
  triggerNewsSentimentAnalysis,
  triggerNewsSentimentEscalation
} from './newsSentimentAutoAnalysisReader'
import { bindNewsSentimentAnalysisRuntime } from './newsSentimentRuntimeBinding'

const AS_OF = '2026-12-21T00:15:00.000Z'
const ENABLED_AT = '2026-12-21T00:00:00.000Z'
let dir: string | undefined
let jobRuntime: ReturnType<typeof createJobRuntime> | undefined

afterEach(() => {
  configureIntelligenceRuntime(undefined)
  resetNewsSentimentAnalysisTrigger()
  setNewsSentimentAnalysisPorts({
    ledger: { listLatestSignalLedgerStates: () => [] },
    runs: { getRun: () => undefined }
  })
  resetCapabilityQuerySignalProducersForTests()
  jobRuntime?.stopAll()
  jobRuntime = undefined
  if (dir !== undefined) {
    rmSync(dir, { recursive: true, force: true })
    dir = undefined
  }
})

function configureRuntime(): void {
  dir = mkdtempSync(join(tmpdir(), 'intelligence-news-binding-'))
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
    readPorts: { get: () => undefined },
    getAppLanguage: async () => 'zh-CN',
    getTimeZone: () => 'UTC',
    getProviderState: async () => ({}),
    createPlatformWebSocket: () => (class {} as never)
  } as never)
}

function record() {
  return {
    itemId: 'item-1', sourceId: 'coindesk-rss', storyKey: 'story-1',
    title: 'Exchange outflow', titleZh: '交易所流出', publishedAt: '2026-12-21T00:10:00.000Z',
    scoredAt: AS_OF, polarity: 'bearish', strength: 4, confidence: 80,
    symbols: ['BTC'], reasonCode: 'etf-outflow', evidenceQuote: 'outflow',
    engine: 'model', caveats: [], impactGrade: { magnitude: 6 }
  } as never
}

function repository() {
  return {
    listLatestSignalLedgerStates: () => [{
      changeHash: 'story-1', decision: 'queued', reasonCode: 'sentiment-story-strong', analysisRunId: null
    }],
    getRun: () => undefined
  }
}

describe('news sentiment late bindings (production outage 2026-12-22)', () => {
  it('挂上后判定落库会立刻请求分析、升级行也会请求分析', async () => {
    configureRuntime()
    const requestAnalysis = vi.fn(async (_request: unknown) => ({ state: 'queued' }))
    const log = vi.fn()
    bindNewsSentimentAnalysisRuntime({
      repository: repository(),
      requestAnalysis: requestAnalysis as never,
      baseline: { read: () => ENABLED_AT, init: () => ENABLED_AT },
      log
    })

    await triggerNewsSentimentAnalysis(record())
    expect(requestAnalysis).toHaveBeenCalledTimes(1)
    expect(requestAnalysis.mock.calls[0]?.[0]).toMatchObject({
      groupType: 'sentiment',
      signals: [expect.objectContaining({
        signal: expect.objectContaining({ moduleId: 'news-sentiment', ruleId: 'strong-story', dedupeKey: 'story-1' })
      })]
    })

    await triggerNewsSentimentEscalation({
      itemId: 'item-2', reason: 'body-missing', bodyChars: 10, bodyState: 'missing',
      publishedAt: '2026-12-21T00:10:00.000Z', createdAt: '2026-12-21T00:12:00.000Z', attempts: 1
    } as never)
    expect(requestAnalysis).toHaveBeenCalledTimes(2)
    expect(requestAnalysis.mock.calls[1]?.[0]).toMatchObject({
      groupType: 'sentiment',
      signals: [expect.objectContaining({
        signal: expect.objectContaining({ ruleId: 'body-missing', dedupeKey: 'item:item-2' })
      })]
    })
  })

  it('旧 admission 迁移按成功运行集合注入：已成功的写 succeeded、未分析的写 terminal', () => {
    configureRuntime()
    const store = configuredIntelligenceSelfRuntime()!.newsStore()!
    const admission = (itemId: string) => buildNewsSentimentRecord({
      item: { itemId, sourceId: 'binance-square-news', publishedAt: '2026-12-20T01:00:00.000Z', title: itemId },
      judgment: { polarity: 'neutral', symbols: [], reasonCode: 'other', entities: [], eventKind: 'other', caveats: [] },
      scoredLanguage: 'zh-CN', entities: [], eventKind: 'other', promptVersion: 'news-admission-v1', bodyCaveats: [], caveats: [],
      now: '2026-12-20T01:01:00.000Z'
    })
    store.upsertSentiment(admission('legacy-succeeded'))
    store.upsertSentiment(admission('legacy-unanalysed'))
    bindNewsSentimentAnalysisRuntime({
      repository: {
        ...repository(),
        listRuns: () => [
          { id: 'run-succeeded', status: 'succeeded' },
          { id: 'run-failed', status: 'failed' }
        ],
        triggerOf: (runId) => runId === 'run-succeeded'
          ? { changeHash: 'item:legacy-succeeded:retry1' }
          : { changeHash: 'item:legacy-unanalysed' }
      },
      requestAnalysis: vi.fn(async () => ({ state: 'queued' })) as never
    })
    expect(store.getDispatch('legacy-succeeded')).toMatchObject({ state: 'succeeded' })
    expect(store.getDispatch('legacy-succeeded')?.reasonCode).toBeUndefined()
    expect(store.getDispatch('legacy-unanalysed')).toMatchObject({ state: 'terminal', reasonCode: 'sentiment-stale' })
  })

  it('卡片自动分析读口在挂上后走账本仓储', async () => {
    configureRuntime()
    const before = await readNewsSentimentAutoAnalysis({ storyKeys: ['story-1'], asOf: AS_OF })
    expect(before.get('story-1')).toEqual({ state: 'no-record' })
    bindNewsSentimentAnalysisRuntime({
      repository: repository(),
      requestAnalysis: vi.fn(async () => ({ state: 'queued' })) as never
    })
    const views = await readNewsSentimentAutoAnalysis({ storyKeys: ['story-1'], asOf: AS_OF })
    expect(views.get('story-1')).toBeDefined()
    expect(views.get('story-1')).not.toEqual({ state: 'no-record' })
  })

  it('舆情信号 producer 挂上 intelligence 并在首次查询时初始化冷启动基线', async () => {
    configureRuntime()
    const init = vi.fn(() => ENABLED_AT)
    bindNewsSentimentAnalysisRuntime({
      repository: repository(),
      requestAnalysis: vi.fn(async () => ({ state: 'queued' })) as never,
      baseline: { read: () => undefined, init }
    })
    const dispatch = createCapabilityQueryDispatch({ get: () => undefined })
    await expect(dispatch.queryModuleSignals({ asOf: AS_OF })).resolves.toEqual([])
    expect(init).toHaveBeenCalledTimes(1)
  })
})
