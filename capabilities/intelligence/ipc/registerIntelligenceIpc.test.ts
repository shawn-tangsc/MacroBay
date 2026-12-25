import { describe, expect, it } from 'vitest'

import { intelligenceCapabilityManifest } from '../capability.manifest'
import { INTELLIGENCE_IPC_CHANNELS } from '../contracts/intelligenceIpcMethods'
import { registerIntelligenceIpc, type IntelligenceIpcServicePorts } from './registerIntelligenceIpc'
import { configureIntelligenceRuntimeForTests } from '../analysis/intelligenceRuntime'

type Handler = (payload?: unknown) => Promise<unknown> | unknown

function collector(): {
  handlers: Map<string, Handler>
  register: (productId: string, method: string, handler: Handler) => void
} {
  const handlers = new Map<string, Handler>()
  return {
    handlers,
    register: (_productId, method, handler) => {
      if (handlers.has(method)) throw new Error(`duplicate:${method}`)
      handlers.set(method, handler)
    }
  }
}

function servicePorts(overrides: Partial<IntelligenceIpcServicePorts> = {}): IntelligenceIpcServicePorts {
  const service = () => ({
    getTimeline: (query: unknown) => ({ page: 'timeline', query }),
    getMonitoringScope: () => ({ page: 'scope' }),
    ingestNormalizedEvent: (event: unknown) => ({ ingested: event }),
    getWorkspaceState: (input: unknown) => ({ page: 'workspace', input }),
    getWorkspaceTimeline: (input: unknown) => ({ page: 'workspace-timeline', input }),
    getSentimentAggregates: (input: unknown) => ({ page: 'aggregates', input }),
    getDetail: (input: unknown) => ({ page: 'detail', input }),
    getOperationsHealth: () => ({ page: 'operations' }),
    retryItemAssessment: (input: unknown) => ({ page: 'retry', input })
  }) as never
  return { service, ...overrides }
}

describe('intelligence capability IPC registration', () => {
  it('declares the same channels in manifest ipc and the channel registry', () => {
    const manifestChannels = intelligenceCapabilityManifest.ipc
      .map((entry) => entry.channel)
      .sort()
    expect(manifestChannels).toEqual(Object.values(INTELLIGENCE_IPC_CHANNELS).sort())
    expect(new Set(manifestChannels).size).toBe(manifestChannels.length)
  })

  it('registers every declared channel under the injected productId', () => {
    const { handlers, register } = collector()
    registerIntelligenceIpc(register as never, 'test-product', servicePorts())
    expect([...handlers.keys()].sort()).toEqual(Object.values(INTELLIGENCE_IPC_CHANNELS).sort())
  })

  it('serves the intelligence service handlers through the injected service', async () => {
    const { handlers, register } = collector()
    registerIntelligenceIpc(register as never, 'test-product', servicePorts())
    await expect(handlers.get(INTELLIGENCE_IPC_CHANNELS.getTimeline)!({ filter: 'watchlist', limit: 5 }))
      .resolves.toEqual({ page: 'timeline', query: { filter: 'watchlist', limit: 5 } })
    await expect(handlers.get(INTELLIGENCE_IPC_CHANNELS.getOperationsHealth)!({}))
      .resolves.toEqual({ page: 'operations' })
    await expect(handlers.get(INTELLIGENCE_IPC_CHANNELS.retryItemAssessment)!({}))
      .rejects.toThrow('itemId is required.')
    await expect(handlers.get(INTELLIGENCE_IPC_CHANNELS.getWorkspaceState)!({ view: 'nope' }))
      .rejects.toThrow('Unknown workspace view')
  })

  it('fails closed with named errors when news sentiment or queries are not wired', async () => {
    const { handlers, register } = collector()
    registerIntelligenceIpc(register as never, 'test-product', servicePorts())
    await expect(handlers.get(INTELLIGENCE_IPC_CHANNELS.getNewsSentiment)!({ asOf: '2026-07-08T00:00:00.000Z' }))
      .rejects.toThrow('News sentiment is unavailable.')
    await expect(handlers.get(INTELLIGENCE_IPC_CHANNELS.getNewsSentimentPatrol)!({}))
      .rejects.toThrow('Hot topics patrol is unavailable.')
    await expect(handlers.get(INTELLIGENCE_IPC_CHANNELS.getSquareHotTopicsBoard)!({}))
      .rejects.toThrow('Square hot topics board is unavailable.')
    await expect(handlers.get(INTELLIGENCE_IPC_CHANNELS.rebuildNewsSentiment)!({}))
      .rejects.toThrow('News sentiment is unavailable.')
    await expect(handlers.get(INTELLIGENCE_IPC_CHANNELS.querySentimentSnapshot)!({}))
      .rejects.toThrow('intelligence-ipc-queries-unavailable')
  })

  it('enqueues the enrich job on rebuild and the score job on save; rescore calls requeueUnjudgedNews instead of enqueuing score', async () => {
    const { handlers, register } = collector()
    const enqueued: Array<{ jobIds: readonly string[]; payload: unknown }> = []
    const saved: unknown[] = []
    registerIntelligenceIpc(register as never, 'test-product', servicePorts({
      newsSentiment: {
        query: {
          query: async (input) => ({ state: 'available', input }),
          getItem: async (input) => ({ itemId: input.itemId, asOf: input.asOf })
        },
        settings: {
          get: () => ({ enabled: true }),
          save: async (patch) => {
            saved.push(patch)
            return { saved: patch }
          }
        },
        rebuildStorage: () => ({ quarantinedCopy: 'copy-1' }),
        scoring: {},
        requeueUnjudgedNews: async (input) => ({ queued: true, considered: 0, queuedCount: 0, skipped: 0, windowMs: input.windowMs }),
        readPatrol: () => ({ rounds: [] })
      },
      enqueuePipelineJobs: async (jobIds, payload) => {
        enqueued.push({ jobIds, payload })
      }
    }))
    await expect(handlers.get(INTELLIGENCE_IPC_CHANNELS.rebuildNewsSentiment)!({}))
      .resolves.toEqual({ queued: true, quarantinedCopy: 'copy-1' })
    await expect(handlers.get(INTELLIGENCE_IPC_CHANNELS.rescoreNewsSentiment)!({}))
      .resolves.toMatchObject({ queued: true, considered: 0, queuedCount: 0, skipped: 0, windowMs: 3 * 60 * 60 * 1000 })
    await expect(handlers.get(INTELLIGENCE_IPC_CHANNELS.saveNewsSentimentSettings)!({ enabled: false }))
      .resolves.toEqual({ saved: { enabled: false } })
    expect(enqueued).toEqual([
      { jobIds: ['market-intelligence.enrichNewsDocuments'], payload: { rebuild: true } },
      { jobIds: ['market-intelligence.scoreNewsSentiment'], payload: {} }
    ])
    expect(saved).toEqual([{ enabled: false }])
  })

  it('serves the square hot topics board through the injected readBoard port', async () => {
    const { handlers, register } = collector()
    const board = {
      state: 'expired' as const,
      capturedAt: '2026-12-23T01:00:00.000Z',
      sourcePage: 'https://www.binance.com/en/square/trends',
      rows: [{ rank: 1, topicTag: '#BTC', topicUrl: 'https://www.binance.com/en/square/hashtag/BTC', coinSymbol: 'BTC' }]
    }
    registerIntelligenceIpc(register as never, 'test-product', servicePorts({
      newsSentiment: {
        readBoard: () => board
      }
    }))
    await expect(handlers.get(INTELLIGENCE_IPC_CHANNELS.getSquareHotTopicsBoard)!({}))
      .resolves.toEqual(board)
  })

  it('serves the monkey squad status through the injected readonly port; fails closed when unwired', async () => {
    const { handlers, register } = collector()
    registerIntelligenceIpc(register as never, 'test-product', servicePorts())
    await expect(Promise.resolve(handlers.get(INTELLIGENCE_IPC_CHANNELS.getMonkeySquadStatus)!({})))
      .rejects.toThrow('Monkey squad status is unavailable.')
    const { handlers: wired, register: registerWired } = collector()
    const status = {
      state: 'available' as const,
      asOf: '2026-12-25T12:00:00.000Z',
      members: [],
      sources: { analysisRuns: 'available' as const, taskRegistry: 'available' as const }
    }
    registerIntelligenceIpc(registerWired as never, 'test-product', servicePorts({ monkeySquadStatus: () => status }))
    await expect(wired.get(INTELLIGENCE_IPC_CHANNELS.getMonkeySquadStatus)!({})).resolves.toEqual(status)
  })

  it('serves and validates the news interest profile through the injected port', async () => {
    const { handlers, register } = collector()
    type Profile = { topics: string[]; threshold: number; enabled: boolean; updatedAt: string }
    let stored: Profile = { topics: [], threshold: 5, enabled: false, updatedAt: '' }
    let stamp = 0
    registerIntelligenceIpc(register as never, 'test-product', servicePorts({
      newsInterestProfile: {
        readResult: () => ({ state: 'ok', profile: stored }),
        save: (input) => {
          const topics = [...new Set(input.topics.split(/\r?\n/u).map((line) => line.trim()).filter(Boolean))]
          stored = {
            topics,
            threshold: input.threshold ?? stored.threshold,
            enabled: topics.length > 0,
            updatedAt: `t${++stamp}`
          }
          return stored
        }
      }
    }))
    await expect(handlers.get(INTELLIGENCE_IPC_CHANNELS.getNewsInterestProfile)!())
      .resolves.toEqual({ topics: [], threshold: 5, enabled: false, updatedAt: '' })
    await expect(handlers.get(INTELLIGENCE_IPC_CHANNELS.saveNewsInterestProfile)!({ topics: 'BTC\nETF', threshold: 7 }))
      .resolves.toMatchObject({ topics: ['BTC', 'ETF'], threshold: 7, enabled: true })
    // 清空方向只关闭、不重置已存门槛（threshold 缺省沿用当前值）。
    await expect(handlers.get(INTELLIGENCE_IPC_CHANNELS.saveNewsInterestProfile)!({ topics: '' }))
      .resolves.toMatchObject({ topics: [], threshold: 7, enabled: false })
    await expect(handlers.get(INTELLIGENCE_IPC_CHANNELS.saveNewsInterestProfile)!({ topics: 'BTC', threshold: 0 }))
      .rejects.toThrow('threshold must be an integer from 1 to 10.')
    await expect(handlers.get(INTELLIGENCE_IPC_CHANNELS.saveNewsInterestProfile)!({ topics: 'BTC', threshold: 11 }))
      .rejects.toThrow('threshold must be an integer from 1 to 10.')
    await expect(handlers.get(INTELLIGENCE_IPC_CHANNELS.saveNewsInterestProfile)!({
      topics: Array.from({ length: 21 }, (_, index) => `方向${index}`).join('\n'),
      threshold: 5
    })).rejects.toThrow('At most 20 topics are allowed.')
    await expect(handlers.get(INTELLIGENCE_IPC_CHANNELS.saveNewsInterestProfile)!({ topics: 123 }))
      .rejects.toThrow('topics must be one topic per line.')
    await expect(handlers.get(INTELLIGENCE_IPC_CHANNELS.saveNewsInterestProfile)!(null))
      .rejects.toThrow('A profile patch is required.')
  })

  it('fails closed when the news interest profile port is missing or the write does not read back', async () => {
    const { handlers, register } = collector()
    registerIntelligenceIpc(register as never, 'test-product', servicePorts())
    await expect(handlers.get(INTELLIGENCE_IPC_CHANNELS.getNewsInterestProfile)!())
      .rejects.toThrow('News interest profile is unavailable.')
    await expect(handlers.get(INTELLIGENCE_IPC_CHANNELS.saveNewsInterestProfile)!({ topics: 'BTC', threshold: 5 }))
      .rejects.toThrow('News interest profile is unavailable.')

    const { handlers: nonPersistent, register: registerNonPersistent } = collector()
    let saved: { topics: string[]; threshold: number; enabled: boolean; updatedAt: string } = {
      topics: [], threshold: 5, enabled: false, updatedAt: ''
    }
    registerIntelligenceIpc(registerNonPersistent as never, 'test-product', servicePorts({
      newsInterestProfile: {
        readResult: () => ({ state: 'ok', profile: { topics: [], threshold: 5, enabled: false, updatedAt: '' } }),
        save: () => {
          saved = { topics: ['BTC'], threshold: 5, enabled: true, updatedAt: 't1' }
          return saved
        }
      }
    }))
    await expect(nonPersistent.get(INTELLIGENCE_IPC_CHANNELS.saveNewsInterestProfile)!({ topics: 'BTC', threshold: 5 }))
      .rejects.toThrow('News interest profile could not be saved.')
  })

  it('keeps profile missing and read-failure separate: missing reads as empty, error rejects and refuses to save', async () => {
    const { handlers, register } = collector()
    let savedCalls = 0
    let current: { state: 'missing' } | { state: 'error'; reason: 'invalid-json' } = { state: 'missing' }
    registerIntelligenceIpc(register as never, 'test-product', servicePorts({
      newsInterestProfile: {
        readResult: () => current,
        save: () => {
          savedCalls += 1
          return { topics: ['BTC'], threshold: 5, enabled: true, updatedAt: 't1' }
        }
      }
    }))
    await expect(handlers.get(INTELLIGENCE_IPC_CHANNELS.getNewsInterestProfile)!())
      .resolves.toEqual({ topics: [], threshold: 5, enabled: false, updatedAt: '' })

    current = { state: 'error', reason: 'invalid-json' }
    await expect(handlers.get(INTELLIGENCE_IPC_CHANNELS.getNewsInterestProfile)!())
      .rejects.toThrow('News interest profile could not be read (invalid-json).')
    await expect(handlers.get(INTELLIGENCE_IPC_CHANNELS.saveNewsInterestProfile)!({ topics: 'BTC', threshold: 5 }))
      .rejects.toThrow('News interest profile could not be read (invalid-json).')
    expect(savedCalls).toBe(0)
  })

  it('forwards the six read queries after payload validation', async () => {
    const { handlers, register } = collector()
    const called: string[] = []
    registerIntelligenceIpc(register as never, 'test-product', servicePorts({
      queries: {
        querySentimentSnapshot: async (input: { asOf: string }) => {
          called.push(`snapshot:${input.asOf}`)
          return { queryType: 'query_sentiment_snapshot' }
        },
        querySentimentSeries: async () => ({ queryType: 'query_sentiment_series' }),
        queryRelatedEvents: async () => ({ queryType: 'query_related_events' }),
        queryImpactTimeline: async () => ({ queryType: 'query_impact_timeline' }),
        getSourceHealth: async () => ({ queryType: 'get_source_health' }),
        getEvidenceExcerpt: async (input: { asOf: string }) => {
          called.push(`evidence:${input.asOf}`)
          return { queryType: 'get_evidence_excerpt' }
        }
      } as never
    }))
    await expect(handlers.get(INTELLIGENCE_IPC_CHANNELS.querySentimentSnapshot)!({ asOf: '2026-07-08T10:30:00.000Z' }))
      .resolves.toEqual({ queryType: 'query_sentiment_snapshot' })
    await expect(handlers.get(INTELLIGENCE_IPC_CHANNELS.getEvidenceExcerpt)!({ asOf: '2026-07-08T10:30:00.000Z', itemId: 'i1' }))
      .resolves.toEqual({ queryType: 'get_evidence_excerpt' })
    await expect(handlers.get(INTELLIGENCE_IPC_CHANNELS.querySentimentSnapshot)!({}))
      .rejects.toThrow('asOf is required.')
    await expect(handlers.get(INTELLIGENCE_IPC_CHANNELS.getEvidenceExcerpt)!({ asOf: '2026-07-08T10:30:00.000Z' }))
      .rejects.toThrow('evidenceRefId, itemId, impactId, or clusterId is required.')
    expect(called).toEqual(['snapshot:2026-07-08T10:30:00.000Z', 'evidence:2026-07-08T10:30:00.000Z'])
  })

  it('self-registers from the runtime ports and service ports, once per configure cycle', () => {
    const { handlers, register } = collector()
    configureIntelligenceRuntimeForTests({
      ports: { productId: 'test-product', ipc: { register: register as never, emit: () => undefined } },
      ipcServices: servicePorts()
    })
    expect(handlers.size).toBe(Object.values(INTELLIGENCE_IPC_CHANNELS).length)
    // 再次 configure 不重复注册（ProductIpcRegistrar 遇重复通道直接抛错）。
    configureIntelligenceRuntimeForTests({
      ports: { productId: 'test-product', ipc: { register: register as never, emit: () => undefined } },
      ipcServices: servicePorts()
    })
    expect(handlers.size).toBe(Object.values(INTELLIGENCE_IPC_CHANNELS).length)
    configureIntelligenceRuntimeForTests(undefined)
  })
})
