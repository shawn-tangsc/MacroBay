import { join } from 'node:path'

import type { JobRuntime } from '@platform/jobs'
import type { SourceRequestGovernancePolicy } from '@capabilities/data-sources'

import {
  createMarketCandlesStore,
  marketCandlesStoragePolicy,
  type MarketCandlesStore
} from '../market-candles/marketCandlesStore'
import { registerMarketKlineRetentionJob } from '../market-candles/marketCandlesRetentionJob'
import {
  KLINE_INVALID_DRAWING,
  MARKET_KLINE_IPC_METHODS,
  MARKET_KLINE_SOURCE_ID,
  emptyDrawingsResult,
  parseKlineDrawingsInput,
  unavailableKlineResult,
  type KlineDrawingsResult,
  type KlineQueryResult,
  type KlineQuote
} from './klineContracts'
import { createFapiKlineClient } from './klineBinanceClient'
import { createMarketKlineCollector } from './klineCollector'
import { createMarketKlineQueryService } from './klineQuery'
import { registerMarketKlineCollectJob } from './klineJobs'
import {
  chartDrawingsStoragePolicy,
  createChartDrawingsStore,
  type ChartDrawingsStore
} from './klineDrawingsStore'

type QueueLike = Readonly<{
  enqueue: <T>(request: Readonly<{
    sourceId: string
    policy: SourceRequestGovernancePolicy
    intent?: 'automatic' | 'user' | 'run-now'
    signal?: AbortSignal
    run: () => Promise<T>
  }>) => Promise<T>
}>

type Profile = Readonly<{ enabled?: boolean }>

export type MarketKlineRuntime = Readonly<{
  query: (payload: unknown) => Promise<KlineQueryResult>
  handleDrawings: (payload: unknown) => Promise<KlineDrawingsResult>
  runCollector: () => Promise<unknown>
  registerJobs: (jobRuntime: JobRuntime) => void
  dispose: () => void
}>

/**
 * 行情 K 线后端运行期：六档本地读口、fapi 增量采集、保留期清理与用户画线库。
 * 全部存储按需打开；未配置或存储打不开时读口/画线各自具名 unavailable，不抛到 IPC 层。
 */
export function createMarketKlineRuntime(input: Readonly<{
  dataDir: () => string
  resolveProfile?: (sourceId: string) => Promise<Profile>
  fetch?: typeof fetch
  governanceQueue?: QueueLike
  now: () => number
  log?: (level: 'info' | 'warn', event: string, fields?: Readonly<Record<string, unknown>>) => void
}>): MarketKlineRuntime {
  let store: MarketCandlesStore | undefined
  let drawingsStore: ChartDrawingsStore | undefined
  let queryService: ReturnType<typeof createMarketKlineQueryService> | undefined
  const storeOf = (): MarketCandlesStore =>
    (store ??= createMarketCandlesStore(join(input.dataDir(), marketCandlesStoragePolicy.fileName)))
  const drawingsOf = (): ChartDrawingsStore =>
    (drawingsStore ??= createChartDrawingsStore(join(input.dataDir(), chartDrawingsStoragePolicy.fileName), {
      now: input.now
    }))

  const client = createFapiKlineClient({
    ...(input.fetch === undefined ? {} : { fetch: input.fetch }),
    ...(input.governanceQueue === undefined ? {} : { governanceQueue: input.governanceQueue }),
    now: input.now
  })
  const resolveProfile = input.resolveProfile ?? (async () => ({ enabled: false }))
  const quoteReader = async (symbol: string): Promise<KlineQuote> => {
    let profile: Profile
    try {
      profile = await resolveProfile(MARKET_KLINE_SOURCE_ID)
    } catch {
      return Object.freeze({ state: 'unavailable' as const, sourceId: MARKET_KLINE_SOURCE_ID, failureCode: 'source-disabled' })
    }
    if (profile.enabled !== true) {
      return Object.freeze({ state: 'unavailable' as const, sourceId: MARKET_KLINE_SOURCE_ID, failureCode: 'source-disabled' })
    }
    const outcome = await client.fetchQuote(symbol as never)
    if (!outcome.ok) {
      return Object.freeze({
        state: 'unavailable' as const,
        sourceId: MARKET_KLINE_SOURCE_ID,
        failureCode: outcome.code
      })
    }
    return Object.freeze({
      state: 'available' as const,
      price: outcome.price,
      atMs: outcome.atMs,
      sourceId: MARKET_KLINE_SOURCE_ID
    })
  }
  const formingReader = async (symbol: string, interval: string) => {
    let profile: Profile
    try {
      profile = await resolveProfile(MARKET_KLINE_SOURCE_ID)
    } catch {
      return undefined
    }
    if (profile.enabled !== true) return undefined
    const outcome = await client.fetchFormingBar({
      symbol: symbol as never,
      interval: interval as never
    })
    return outcome.ok ? outcome.forming : undefined
  }
  const collector = createMarketKlineCollector({
    store: {
      appendClosed: (...args) => storeOf().appendClosed(...args),
      latestCandle: (...args) => storeOf().latestCandle(...args),
      meta: (...args) => storeOf().meta(...args),
      setMeta: (...args) => storeOf().setMeta(...args)
    },
    client,
    resolveProfile,
    now: input.now,
    ...(input.log === undefined ? {} : { log: input.log })
  })

  async function query(payload: unknown): Promise<KlineQueryResult> {
    let opened: MarketCandlesStore
    try {
      opened = storeOf()
    } catch {
      return unavailableKlineResult(payload, 'storage-unavailable', input.now())
    }
    queryService ??= createMarketKlineQueryService({
      store: opened,
      now: input.now,
      quoteReader,
      formingReader
    })
    return queryService.query(payload)
  }

  async function handleDrawings(payload: unknown): Promise<KlineDrawingsResult> {
    const parsed = parseKlineDrawingsInput(payload)
    if (parsed === undefined) return emptyDrawingsResult('invalid-request')
    let opened: ChartDrawingsStore
    try {
      opened = drawingsOf()
    } catch {
      return emptyDrawingsResult('storage-unavailable')
    }
    if (parsed.action === 'list') {
      return Object.freeze({
        state: 'available' as const,
        drawings: Object.freeze(opened.list().filter(item => item.symbol === parsed.symbol)),
        aiLines: Object.freeze({ state: 'not-integrated' as const })
      })
    }
    if (parsed.action === 'save') {
      const saved = opened.save(parsed.drawing)
      if (!saved.ok) return emptyDrawingsResult(saved.failureCode ?? KLINE_INVALID_DRAWING)
      return Object.freeze({
        state: 'available' as const,
        drawings: opened.list(),
        aiLines: Object.freeze({ state: 'not-integrated' as const }),
        saved: saved.drawing
      })
    }
    const removed = opened.delete(parsed.id)
    if (!removed.ok) return emptyDrawingsResult(removed.failureCode)
    return Object.freeze({
      state: 'available' as const,
      drawings: opened.list(),
      aiLines: Object.freeze({ state: 'not-integrated' as const }),
      deletedId: parsed.id
    })
  }

  return Object.freeze({
    query,
    handleDrawings,
    runCollector: () => collector.run(),
    registerJobs: jobRuntime => {
      registerMarketKlineCollectJob(jobRuntime, { collector, ...(input.log === undefined ? {} : { log: input.log }) })
      registerMarketKlineRetentionJob(jobRuntime, {
        dataDir: input.dataDir,
        now: input.now,
        ...(input.log === undefined ? {} : { log: input.log })
      })
    },
    dispose: () => {
      collector.dispose()
      try { store?.close() } catch { /* already closed */ }
      try { drawingsStore?.close() } catch { /* already closed */ }
      store = undefined
      drawingsStore = undefined
      queryService = undefined
    }
  })
}
