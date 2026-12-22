import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { CapabilityReadPortLookup } from '@platform/capability-registry/runtimePorts'
import type { RawRecordStore } from '../application/rawRecordStore'
import type { IntelligenceSourceDefinition } from '../schema/intelligenceSource'
import {
  configureDataSourcesRuntime,
  configureDataSourcesServicePorts
} from '../application/dataSourcesRuntime'
import { configureSourceRegistry } from '../application/sourceRegistry'
import {
  createLateBoundMarketHistoryRetention,
  logRetentionStoreSkip,
  registerMarketRetention,
  type RetentionStoreSkip
} from './marketRetentionRegistration'
import { MARKET_HISTORY_RETENTION_JOB_ID } from './marketHistoryRetentionJob'

const catalogEntry: IntelligenceSourceDefinition = {
  sourceId: 'retention-test-source',
  displayName: 'Retention test source',
  sourceGroup: 'official-source',
  adapterType: 'rss-poller',
  executionMode: 'polling',
  authMode: 'none',
  category: 'macro',
  trustLevel: 'high',
  language: 'en',
  defaultCollectionPreset: 'balanced',
  defaultRetentionMode: 'balanced',
  defaultScopePolicy: 'all',
  supportsSentiment: true,
  supportsRunNow: true,
  supportsReplay: true,
  collectionOwner: 'adapter',
  sourceSpecificFields: [],
  visibility: 'visible',
  parserStrategy: 'retention-v1',
  adapterConfig: {},
  sourceKind: 'official-macro',
  applicabilityMode: 'global',
  focusMarkets: ['global-macro']
}

const CALENDAR_OFFICIAL_FEEDS = { officialSourceIds: () => ['retention-test-source'], availability: () => ({ state: 'enabled' as const }) }

function readPortsOf(entries: Readonly<Record<string, unknown>>): CapabilityReadPortLookup {
  return Object.freeze({
    get: <T = unknown>(capabilityId: string): T | undefined => entries[capabilityId] as T | undefined
  })
}

type BarStore = Readonly<{
  retention: (cutoffs: unknown) => { thinned: number; deleted: number; oldestKeptAtMs: number | null }
  note: (key: string, value: string) => void
}>

function barStore(called?: string[]): BarStore {
  return {
    retention: () => {
      called?.push('bar')
      return { thinned: 0, deleted: 0, oldestKeptAtMs: null }
    },
    note: () => undefined
  }
}

function analysisRepository(called?: string[], notes?: Map<string, string>) {
  return {
    retention: () => {
      called?.push('analysis')
      return { deleted: 0, ledgerDeleted: 0, triggerLedgerDeleted: 4, oldestKeptAtMs: null }
    },
    note: (key: string, value: string) => { notes?.set(key, value) },
    analysisIo: {
      retention: (input: Record<string, unknown>) => {
        called?.push('analysisIo')
        return { deleted: 0, deletedInterpretation: 0, deletedOther: 0, bytesBefore: 20, bytesAfter: 20, oldestKeptAtMs: null, input }
      }
    }
  }
}

function newsTarget(called?: string[]) {
  return {
    retention: () => {
      called?.push('news')
      return { thinned: 0, deleted: 2, oldestKeptAtMs: null }
    },
    note: () => undefined
  }
}

function rawRecordStore(called?: string[], prune?: RawRecordStore['pruneRawRecords']) {
  const pruneRawRecords: RawRecordStore['pruneRawRecords'] = prune ?? (() => {
      called?.push('raw')
      return { cutoff: 'c', removedRecords: 0, removedPayloadFiles: 0, removedOrphanFiles: 0, reclaimedPayloadBytes: 0, remainingRecords: 0 }
    })
  return { pruneRawRecords }
}

function handlerRuntime(handlers: Map<string, () => Promise<unknown>>) {
  return {
    registerHandler: (id: string, handler: () => Promise<unknown>) => { handlers.set(id, handler) },
    setSchedule: () => undefined,
    enqueueDefinition: async () => ({ id: 'run-1' })
  } as never
}

beforeEach(() => {
  configureSourceRegistry({
    sourceCatalogEntries: [catalogEntry],
    providerSourceItems: { binance: [] }
  })
})

afterEach(() => {
  configureDataSourcesRuntime(undefined)
  configureDataSourcesServicePorts(undefined)
})

describe('晚绑定保留期目标', () => {
  it('注册时不求值，每次运行时重新取当前目标', async () => {
    const first = barStore()
    const second = barStore()
    const getReadPorts = vi.fn(() => readPortsOf({
      'market-watch': {
        retentionStores: () => ({ macroStore: getReadPorts.mock.calls.length === 1 ? first : second, skipReasons: { crossAsset: 'cross-asset-store-unavailable' } })
      }
    }))
    const firstRetention = vi.spyOn(first, 'retention')
    const secondRetention = vi.spyOn(second, 'retention')
    const runner = createLateBoundMarketHistoryRetention({
      readPorts: getReadPorts,
      analysisRepository: () => undefined,
      rawRecordStore: () => undefined
    })

    expect(getReadPorts).not.toHaveBeenCalled()

    await runner.run()
    await runner.run()

    expect(getReadPorts).toHaveBeenCalledTimes(2)
    expect(firstRetention).toHaveBeenCalledTimes(1)
    expect(secondRetention).toHaveBeenCalledTimes(1)
  })

  it('缺一站时其余站照跑，每一站缺失都报一次并带原因', async () => {
    const called: string[] = []
    const reported: RetentionStoreSkip[] = []
    const runner = createLateBoundMarketHistoryRetention({
      readPorts: () => readPortsOf({
        'market-watch': {
          retentionStores: () => ({
            macroStore: barStore(called),
            skipReasons: { crossAsset: 'cross-asset-store-unavailable' }
          })
        },
        intelligence: { newsRetentionTarget: newsTarget(called) }
      }),
      analysisRepository: () => analysisRepository(called) as never,
      rawRecordStore: () => rawRecordStore(called),
      reportSkip: (skip) => reported.push(skip)
    })

    await runner.run()

    expect([...new Set(called)].sort()).toEqual(['analysis', 'analysisIo', 'bar', 'news', 'raw'])
    expect(reported).toEqual([{ store: 'crossAsset', reason: 'cross-asset-store-unavailable' }])
  })

  it('readPorts 未提供时 macro / crossAsset 按默认原因跳过，不静默少站', async () => {
    const called: string[] = []
    const reported: RetentionStoreSkip[] = []
    const runner = createLateBoundMarketHistoryRetention({
      readPorts: () => undefined,
      analysisRepository: () => analysisRepository(called) as never,
      rawRecordStore: () => rawRecordStore(called),
      reportSkip: (skip) => reported.push(skip)
    })

    await runner.run()

    expect(reported.map((skip) => skip.store).sort()).toEqual(['crossAsset', 'macro', 'news'])
    expect(reported.find((skip) => skip.store === 'crossAsset')).toEqual({ store: 'crossAsset', reason: 'cross-asset-store-unavailable' })
    expect(reported.find((skip) => skip.store === 'macro')).toEqual({ store: 'macro', reason: 'store-unavailable' })
    expect(reported.find((skip) => skip.store === 'news')).toEqual({ store: 'news', reason: 'store-unavailable' })
  })

  it('缺失的原始记录库按默认原因记下（skipReasons 缺省时也不丢）', () => {
    const reported: RetentionStoreSkip[] = []
    const runner = createLateBoundMarketHistoryRetention({
      readPorts: () => readPortsOf({
        'market-watch': { retentionStores: () => ({ macroStore: barStore(), crossAssetStore: barStore(), skipReasons: {} }) }
      }),
      analysisRepository: () => undefined,
      rawRecordStore: () => undefined,
      reportSkip: (skip) => reported.push(skip)
    })
    return runner.run().then(() => {
      expect(reported.find((skip) => skip.store === 'rawRecords')).toEqual({ store: 'rawRecords', reason: 'store-unavailable' })
    })
  })

  it('跳过那一行是 JSON marker，带 store 与 reason', () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined)
    logRetentionStoreSkip({ store: 'crossAsset', reason: 'cross-asset-store-unavailable' })
    expect(log).toHaveBeenCalledTimes(1)
    expect(JSON.parse(String(log.mock.calls[0]?.[0]))).toEqual({
      marker: 'RETENTION_STORE_SKIPPED', store: 'crossAsset', reason: 'cross-asset-store-unavailable'
    })
    log.mockRestore()
  })
})

describe('调用记录的清理：两条窗口 + 一行只有数与时刻的日志（用户 2026-12-13）', () => {
  it('给清理那站两条截止时刻（判读三十天、其余七天），并留一行不含正文的日志', async () => {
    const given: Array<Record<string, unknown>> = []
    const logs: string[] = []
    const runner = createLateBoundMarketHistoryRetention({
      readPorts: () => readPortsOf({ 'market-watch': { retentionStores: () => ({ macroStore: barStore(), skipReasons: {} }) } }),
      analysisRepository: () => ({
        retention: () => ({ deleted: 0, ledgerDeleted: 0, triggerLedgerDeleted: 0, oldestKeptAtMs: null }),
        note: () => undefined,
        analysisIo: {
          retention: (input: Record<string, unknown>) => {
            given.push(input)
            return { deleted: 3, deletedInterpretation: 2, deletedOther: 1, bytesBefore: 100, bytesAfter: 40, oldestKeptAtMs: null }
          }
        }
      }) as never,
      rawRecordStore: () => undefined,
      log: line => logs.push(line)
    })

    await runner.run()

    expect(given).toHaveLength(1)
    const interpretation = Date.parse(String(given[0]!.interpretationCutoffIso))
    const other = Date.parse(String(given[0]!.otherCutoffIso))
    expect(other - interpretation).toBe(23 * 24 * 3_600_000)

    expect(logs).toHaveLength(1)
    const line = JSON.parse(logs[0]!) as Record<string, unknown>
    expect(line).toMatchObject({ marker: 'ANALYSIS_IO_RETENTION', deletedInterpretation: 2, deletedOther: 1, bytesBefore: 100, bytesAfter: 40 })
    expect(line.interpretationCutoff).toBe(given[0]!.interpretationCutoffIso)
    expect(line.otherCutoff).toBe(given[0]!.otherCutoffIso)
    expect(logs[0]).not.toContain('prompt')
    expect(logs[0]).not.toContain('output')
  })
})

describe('装配把调用记录与原始记录接到同一跑', () => {
  const atMs = Date.UTC(2026, 9, 15, 12, 0, 0)

  it('分析仓的 note 在跑完后写下两站结果', async () => {
    const notes = new Map<string, string>()
    const runner = createLateBoundMarketHistoryRetention({
      readPorts: () => readPortsOf({ 'market-watch': { retentionStores: () => ({ macroStore: barStore(), crossAssetStore: barStore(), skipReasons: {} }) } }),
      analysisRepository: () => analysisRepository([], notes) as never,
      rawRecordStore: () => undefined
    })

    await runner.run()

    expect(notes.get('analysis.retention.lastTriggerLedgerDeleted')).toBe('4')
    expect(notes.get('analysis-io.retention.lastBytesBefore')).toBe('20')
    expect(notes.get('analysis-io.retention.lastBytesAfter')).toBe('20')
    expect(notes.get('analysis-io.retention.lastDeleted')).toBe('0')
  })

  it('原始记录库与同一颗跑钟一起清理：atMs - 7 天', async () => {
    const prune = vi.fn(() => ({
      cutoff: new Date(atMs - 7 * 24 * 3_600_000).toISOString(),
      removedRecords: 0, removedPayloadFiles: 0, removedOrphanFiles: 48,
      reclaimedPayloadBytes: 251_658, remainingRecords: 740
    }))
    const runner = createLateBoundMarketHistoryRetention({
      readPorts: () => readPortsOf({ 'market-watch': { retentionStores: () => ({ macroStore: barStore(), crossAssetStore: barStore(), skipReasons: {} }) } }),
      analysisRepository: () => analysisRepository() as never,
      rawRecordStore: () => rawRecordStore(undefined, prune)
    })

    await runner.run(atMs)

    expect(prune).toHaveBeenCalledWith({
      retentionDays: 7,
      now: new Date(atMs).toISOString(),
      includeOrphans: true
    })
  })
})

describe('产品装配入口 registerMarketRetention：经统一端口的 readPorts 晚取', () => {
  it('configure 不触发取目标；作业执行时才取 market-watch / intelligence / 平台分析仓，rawRecordStore 仍由产品传入', async () => {
    const retentionStores = vi.fn(() => ({
      macroStore: barStore(),
      crossAssetStore: barStore(),
      skipReasons: {}
    }))
    const intelligencePort = { newsRetentionTarget: newsTarget() }
    const repository = analysisRepository()
    configureDataSourcesRuntime({
      productId: 'fixture-product',
      readPorts: readPortsOf({
        'platform.sourceRegistry': { sourceCatalogEntries: [catalogEntry], providerSourceItems: { binance: [] } },
        'market-watch': { retentionStores },
        'intelligence': intelligencePort,
        'event-watch': { calendarOfficialFeeds: CALENDAR_OFFICIAL_FEEDS }
      }) as never,
      analysisRepository: repository as never
    })

    expect(retentionStores).not.toHaveBeenCalled()

    const handlers = new Map<string, () => Promise<unknown>>()
    registerMarketRetention({
      jobRuntime: handlerRuntime(handlers),
      rawRecordStore: rawRecordStore()
    })
    expect(retentionStores).not.toHaveBeenCalled()

    await handlers.get(MARKET_HISTORY_RETENTION_JOB_ID)!()

    expect(retentionStores).toHaveBeenCalledTimes(1)
  })
})
