import { describe, expect, it, vi } from 'vitest'

import type { IntelligenceSourceDefinition } from '@capabilities/data-sources'
import type { RuntimeStateRecord } from '@platform/jobs'

import {
  createNewsSentimentAnalysisPorts,
  createNewsSentimentSourcePorts
} from './newsSentimentPortAdapters'

const HOUR = 60 * 60 * 1000
const AS_OF = '2026-12-21T10:00:00.000Z'

function definition(overrides: Partial<IntelligenceSourceDefinition> = {}): IntelligenceSourceDefinition {
  return {
    sourceId: 'coindesk-rss',
    displayName: 'CoinDesk RSS',
    sourceGroup: 'mainstream-news',
    adapterType: 'rss-poller',
    executionMode: 'polling',
    authMode: 'none',
    category: 'mainstream-news',
    trustLevel: 'high',
    language: 'en',
    defaultCollectionPreset: 'balanced',
    defaultRetentionMode: 'balanced',
    defaultScopePolicy: 'watchlist-priority',
    supportsSentiment: true,
    supportsRunNow: true,
    supportsReplay: true,
    collectionOwner: 'adapter',
    sourceSpecificFields: [],
    visibility: 'visible',
    parserStrategy: 'rss-v1',
    adapterConfig: {},
    sourceKind: 'market-media',
    applicabilityMode: 'market-domain',
    focusMarkets: ['digital-assets'],
    readiness: 'live',
    ...overrides
  }
}

function runtimeState(overrides: Partial<RuntimeStateRecord> = {}): RuntimeStateRecord {
  return {
    owner: 'product',
    productId: 'market-intelligence',
    resourceId: 'coindesk-rss',
    status: 'idle',
    consecutiveFailures: 0,
    updatedAt: '2026-12-21T09:00:00.000Z',
    lastSuccessAt: '2026-12-21T09:00:00.000Z',
    ...overrides
  }
}

describe('createNewsSentimentSourcePorts（§4.1.19 ② 端口适配迁入能力包）', () => {
  it('覆盖投影：6 小时内成功算 fresh，超过 6 小时算 stale（与原产品适配器同一判据）', () => {
    const { coverage } = createNewsSentimentSourcePorts({
      sourceItems: { get: () => undefined, all: () => [] }
    })

    const fresh = coverage({
      definitions: [definition()],
      runtimeStates: [runtimeState({ lastSuccessAt: new Date(Date.parse(AS_OF) - HOUR).toISOString() })],
      items: [],
      asOf: AS_OF
    })
    expect(fresh[0]?.productionState).toBe('fresh')

    const stale = coverage({
      definitions: [definition()],
      runtimeStates: [runtimeState({ lastSuccessAt: new Date(Date.parse(AS_OF) - 7 * HOUR).toISOString() })],
      items: [],
      asOf: AS_OF
    })
    expect(stale[0]?.productionState).toBe('stale')
  })

  it('适配器把只读视图复制成可变容器（Set 语义不变）', () => {
    const { coverage } = createNewsSentimentSourcePorts({
      sourceItems: { get: () => undefined, all: () => [] }
    })
    const rows = coverage({
      definitions: [definition()],
      runtimeStates: [runtimeState()],
      items: [],
      asOf: AS_OF,
      enabledSourceIds: new Set(['coindesk-rss'])
    })
    expect(rows[0]?.productionState).toBe('fresh')
  })

  it('注入的源项读口原样透传（不自己再造一份表）', () => {
    const get = vi.fn((_sourceId: string) => undefined)
    const all = vi.fn(() => [])
    const { injection } = createNewsSentimentSourcePorts({
      sourceItems: { get: (sourceId) => get(sourceId), all: () => all() }
    })
    expect(injection.sourceItems.get('coindesk-rss')).toBeUndefined()
    expect(injection.sourceItems.all()).toEqual([])
    expect(get).toHaveBeenCalledWith('coindesk-rss')
    expect(all).toHaveBeenCalledTimes(1)
  })
})

describe('createNewsSentimentAnalysisPorts（账本 / 运行读口）', () => {
  it('账本参数原样透传（storyKey 与 storyKey#backoff 不规范化）', () => {
    const seen: string[][] = []
    const ports = createNewsSentimentAnalysisPorts({
      listLatestSignalLedgerStates: (keys) => {
        seen.push([...keys])
        return [{ changeHash: keys[0]!, decision: 'queued', reasonCode: null, analysisRunId: null }]
      },
      getRun: () => undefined
    })
    const rows = ports.ledger.listLatestSignalLedgerStates(['story-key', 'story-key#backoff'])
    expect(seen).toEqual([['story-key', 'story-key#backoff']])
    expect(rows[0]?.reasonCode).toBeNull()
  })

  it('getRun 只放行 status，不把整条运行记录递给能力包', () => {
    const ports = createNewsSentimentAnalysisPorts({
      listLatestSignalLedgerStates: () => [],
      getRun: () => {
        const run = { status: 'published', extra: 'should-not-leak' }
        return run
      }
    })
    expect(ports.runs.getRun('run-1')).toEqual({ status: 'published' })
  })
})
