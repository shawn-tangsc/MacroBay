import { join } from 'node:path'
import { readFile, writeFile } from 'node:fs/promises'

import type { DataSourcesReadPorts } from '@capabilities/data-sources'
import { zeroXRouterSourcePolicy } from '@capabilities/data-sources/browser'
import type { SignalWithWindow } from '@capabilities/shared-contracts'
import type { CapabilityRuntimePorts } from '@platform/capability-registry/runtimePorts'

import { createCockpitExtrasQuery } from '../cockpit/cockpitExtrasRuntime'
import type { CockpitRemoteRequest } from '../cockpit/cockpitRemote'
import { createCockpitRuntime } from '../cockpit/cockpitRuntime'
import { createBinanceLongShortRatioRead } from '../futures-crowding/binanceLongShortRatio'
import { createFuturesCrowdingCollector, type FuturesCrowdingCollector } from '../futures-crowding/futuresCrowdingCollector'
import { createFuturesCrowdingRead } from '../futures-crowding/futuresCrowdingRead'
import { createFuturesCrowdingReader } from '../futures-crowding/futuresCrowdingReader'
import { createFuturesCrowdingSnapshotQuery } from '../futures-crowding/futuresCrowdingSnapshotQuery'
import { liquidationMapReferencePolicy } from '../contracts/liquidationMapReference'
import { longShortRatioPolicy } from '../contracts/longShortRatio'
import { createBinanceFundingRateHistoryClient } from '../funding-rate/binanceFundingRateHistoryClient'
import { queryFundingRateHistoryAsync } from '../funding-rate/fundingRateHistoryQuery'
import { createFundingRateHistoryRefreshService } from '../funding-rate/fundingRateHistoryRefreshService'
import { createBinanceOpenInterestClient } from '../open-interest/binanceOpenInterestClient'
import { queryOpenInterestHistoryAsync } from '../open-interest/openInterestHistoryQuery'
import { createOpenInterestRefreshService } from '../open-interest/openInterestRefreshService'
import { createBinanceMarkPriceClient } from '../perp-mark-price/binanceMarkPriceClient'
import { createPerpMarkPriceReadPort } from '../perp-mark-price/perpMarkPriceRead'
import { PERP_MARK_PRICE_BASES } from '../contracts/perpMarkPrice'
import { queryDerivativesAnalysisExtras } from '../analysis/derivativesAnalysisExtrasQuery'
import { buildPositioningSnapshot } from '../analysis/positioningSnapshot'
import {
  createPositioningSignalProducer,
  createPositioningSignalSchedule,
  createPositioningTriggerRunner
} from '../signals/positioningSignalRuntime'
import { enqueuePositioningSettlementAnalysis } from '../signals/positioningSettlementTrigger'
import {
  positioningPositionStateComboOf,
  type PositioningTriggerStateGate
} from '../signals/positioningTriggerStateGate'
import { createPositioningTriggerStateStore } from './positioningTriggerStateStore'
import type { PositioningSignalReads } from '../signals/positioningGateState'
import type { PositioningTierSnapshot } from '../analysis/positioningTriggerEvaluation'
import { createFundingRateHistorySqliteStore, fundingRateHistoryStoragePolicy } from '../store/fundingRateHistoryStore'
import { createFuturesCrowdingSqliteStore, futuresCrowdingStoragePolicy } from '../store/futuresCrowdingStore'
import { createPerpetualPositioningSqliteStore, perpetualPositioningStoragePolicy } from '../store/perpetualPositioningStore'
import type { DerivativesReadPortInput } from './derivativesReadPorts'

/**
 * derivatives 自建读口（§4.1.19 ① / §4.1.20.6）：平台统一端口下由本能力自己按 `ports.dataDir`
 * 打开存储、按 `ports.platformFetch` 建请求、按 `ports.readPorts` 取跨能力读数，不再由产品把
 * 现成实现传进 `configureDerivativesReadPorts`。
 *
 * 跨能力只走 `ports.readPorts`（不 import 别的能力包）：
 * - `data-sources`：0xRouter 源档案与凭据（`crossAssetProfiles` / `sourceCredentials`）；
 * - `sentiment`：恐惧贪婪日频快照（`queryFearGreedSnapshot`），喂驾驶舱情绪段。
 *
 * 失败语义与产品旧实现逐项一致：
 * - 0xRouter 没配凭据 / 传输失败都归到「读不到」（原因码由包内读口分类）；
 * - 存储打不开：合约拥挤度库按可选能力降级（记日志、退回现取），其余库直接打开；
 * - 未绑定的可选读口不在结果里，`createDerivativesQueryReadServices` 回显式 unavailable。
 */
export type DerivativesOwnedReadPortPorts = Pick<CapabilityRuntimePorts, 'dataDir' | 'platformFetch' | 'readPorts'>
  & Readonly<{
    /** 生产装配才传；只建读口的调用方（用例/过渡）不传就不注册采集作业。 */
    jobRuntime?: CapabilityRuntimePorts['jobRuntime']
    log?: CapabilityRuntimePorts['log']
    notifications?: CapabilityRuntimePorts['notifications']
    getTimeZone?: CapabilityRuntimePorts['getTimeZone']
  }>

export type DerivativesOwnedReadPortsResult = DerivativesReadPortInput & Readonly<{
  /** 启动时按源开关挂/摘三条合约拥挤度采集作业；生产入口 `configureDerivativesRuntime` 调用。 */
  syncFuturesCrowdingSchedules?: () => Promise<void>
  /** 戌狗持续状态签名的持久层（producer/runner/确认规则共用；configure 时交给平台侧确认规则查询）。 */
  positioningTriggerStateGate?: PositioningTriggerStateGate
  /** 戌狗先行触发的查询 producer（注册给平台查询分发，走既有信号扫描）。 */
  positioningSignals?: Readonly<{ query: (input: Readonly<{ asOf: string }>) => Promise<readonly SignalWithWindow[]> }>
  /** 启动时按源开关挂/摘 15 分钟触发与日常读数作业。 */
  syncPositioningSignalSchedules?: () => Promise<void>
}>

type SentimentReadPortShape = Readonly<{
  queryFearGreedSnapshot?: (input: Readonly<{ asOf: string }>) => Promise<
    | Readonly<{ state: 'available'; score: number; observedAt: string }>
    | Readonly<{ state: 'empty' }>
    | Readonly<{ state: 'unavailable'; failureCode?: string }>
  >
}>

function openFuturesCrowdingStore(
  dataDir: string,
  log: CapabilityRuntimePorts['log']
): ReturnType<typeof createFuturesCrowdingSqliteStore> | undefined {
  try {
    const store = createFuturesCrowdingSqliteStore(join(dataDir, futuresCrowdingStoragePolicy.databaseFileName))
    const pruned = store.prune(Date.now() - futuresCrowdingStoragePolicy.retentionDays * 24 * 60 * 60 * 1_000)
    if (pruned.ratioRows > 0 || pruned.snapshotBuckets > 0) log?.('info', 'MI_FUTURES_CROWDING_PRUNED', pruned)
    return store
  } catch (error) {
    log?.('warn', 'MI_FUTURES_CROWDING_STORE_UNAVAILABLE', { reason: String(error).slice(0, 200) })
    return undefined
  }
}

export function createDerivativesOwnedReadPorts(ports: DerivativesOwnedReadPortPorts): DerivativesOwnedReadPortsResult {
  const log = ports.log

  const dataSources = (): Partial<DataSourcesReadPorts> | undefined => {
    try {
      const port = ports.readPorts.get<DataSourcesReadPorts>('data-sources')
      if (port === undefined) return undefined
      // 未配置的 data-sources 读口在 getter 上抛具名错；这里按「没有凭据」处理。
      const crossAssetProfiles = port.crossAssetProfiles
      const sourceCredentials = port.sourceCredentials
      return { crossAssetProfiles, sourceCredentials }
    } catch {
      return undefined
    }
  }

  const zeroXRouterApiKey = async (): Promise<string> => {
    try {
      const port = dataSources()
      if (port?.crossAssetProfiles === undefined || port.sourceCredentials === undefined) return ''
      const profile = await port.crossAssetProfiles.resolveProfile(zeroXRouterSourcePolicy.sourceId)
      const credential = profile.credentialRef === undefined
        ? null
        : await port.sourceCredentials.getByRef(profile.credentialRef)
      return credential?.apiKey ?? ''
    } catch {
      return ''
    }
  }

  const request: CockpitRemoteRequest = async ({ url, apiKey, maximumBodyBytes }) => {
    if (apiKey === '') return { ok: false, reason: 'credential-not-configured' }
    try {
      const response = await ports.platformFetch(url, { headers: { 'X-My-Token': apiKey, accept: 'application/json' } })
      if (!response.ok) return { ok: false, reason: `http-${response.status}` }
      const body = await response.text()
      // 足迹图一次约 1.78MB、鲸鱼快照约 521KB：默认给 4MB 上限，超了按读不到处理。
      if (body.length > (maximumBodyBytes ?? 4 * 1024 * 1024)) return { ok: false, reason: 'response-too-large' }
      return { ok: true, body }
    } catch {
      return { ok: false, reason: 'request-failed' }
    }
  }

  const binanceRatioRead = createBinanceLongShortRatioRead({
    request: async ({ url }) => {
      try {
        const response = await ports.platformFetch(url, { headers: { accept: 'application/json' } })
        if (!response.ok) return { ok: false, reason: `http-${response.status}` }
        return { ok: true, body: await response.text() }
      } catch {
        return { ok: false, reason: 'request-failed' }
      }
    }
  })

  const futuresCrowdingRead = createFuturesCrowdingRead({
    getApiKey: zeroXRouterApiKey,
    request,
    ...(log === undefined ? {} : {
      log: (entry) => log('warn', entry.marker, {
        endpoint: entry.endpoint,
        reasonCode: entry.reasonCode,
        ...(entry.detail === undefined ? {} : { detail: entry.detail })
      })
    })
  })

  const futuresCrowdingStore = openFuturesCrowdingStore(ports.dataDir, log)
  const futuresCrowdingReader = futuresCrowdingStore === undefined
    ? undefined
    : createFuturesCrowdingReader({
        read: futuresCrowdingRead,
        store: futuresCrowdingStore,
        ratioPrimary: (input) => binanceRatioRead.ratios(input)
      })
  const futuresCrowding = futuresCrowdingReader ?? futuresCrowdingRead

  const fundingRateHistoryStore = createFundingRateHistorySqliteStore(
    join(ports.dataDir, fundingRateHistoryStoragePolicy.fileName)
  )
  const perpetualPositioningStore = createPerpetualPositioningSqliteStore(
    join(ports.dataDir, perpetualPositioningStoragePolicy.fileName)
  )

  const cockpitRuntime = createCockpitRuntime({
    dataDir: ports.dataDir,
    apiKey: zeroXRouterApiKey,
    request,
    positioning: perpetualPositioningStore,
    ...(futuresCrowdingStore === undefined ? {} : { ratioStore: futuresCrowdingStore }),
    fundingStore: fundingRateHistoryStore,
    sentiment: async ({ asOf }) => {
      const sentiment = ports.readPorts.get<SentimentReadPortShape>('sentiment')
      if (sentiment?.queryFearGreedSnapshot === undefined) return undefined
      try {
        const read = await sentiment.queryFearGreedSnapshot({ asOf })
        return read.state === 'available' ? { score: read.score, asOf: read.observedAt } : undefined
      } catch {
        return undefined
      }
    },
    ...(log === undefined ? {} : { log })
  })

  const cockpitExtrasQuery = createCockpitExtrasQuery(cockpitRuntime.store)
  const futuresCrowdingSnapshot = createFuturesCrowdingSnapshotQuery(futuresCrowdingStore)
  /**
   * 三条采集作业的调度注册（2026-12-22 补回）：0.5.2 删掉产品装配根时，旧代码里这行
   * `void futuresCrowdingCollector?.sync()` 一并消失，库照常打开、读口照常答，但 4 小时批次与
   * 每小时多空比再没人挂到作业运行时。开关按源项读（footprint 借多空比那格，与旧口径一致），
   * 读不到按关闭处理——不挂作业、不花额度。
   */
  const futuresCrowdingSourceOf = (kind: 'ratio' | 'footprint' | 'liquidation'): string =>
    kind === 'liquidation' ? liquidationMapReferencePolicy.sourceId : longShortRatioPolicy.sourceId
  const futuresCrowdingCollector: FuturesCrowdingCollector | undefined = futuresCrowdingStore === undefined
    || ports.jobRuntime === undefined
    ? undefined
    : createFuturesCrowdingCollector({
        jobRuntime: ports.jobRuntime,
        read: futuresCrowdingRead,
        store: futuresCrowdingStore,
        isEnabled: async (kind) => {
          try {
            return (await dataSources()?.crossAssetProfiles?.resolveProfile(futuresCrowdingSourceOf(kind)))?.enabled === true
          } catch {
            return false
          }
        },
        ...(cockpitRuntime.collector === undefined ? {} : { cockpit: { collect: (input) => cockpitRuntime.collector!.collect(input) } }),
        ...(log === undefined ? {} : { log })
      })
  const positioningEnabled = async (): Promise<boolean> => {
    try {
      return (await dataSources()?.crossAssetProfiles?.resolveProfile('binance-futures-positioning'))?.enabled === true
    } catch {
      return false
    }
  }
  const perpMarkPriceSourceState = async (): Promise<'enabled' | 'disabled' | 'unwired'> => {
    const port = dataSources()
    if (port?.crossAssetProfiles === undefined) return 'unwired'
    try {
      const profile = await port.crossAssetProfiles.resolveProfile('binance-futures-positioning')
      return profile?.enabled === true ? 'enabled' : 'disabled'
    } catch {
      return 'unwired'
    }
  }
  const perpMarkPriceReader = createPerpMarkPriceReadPort({
    client: createBinanceMarkPriceClient({ platformFetch: ports.platformFetch }),
    sourceState: perpMarkPriceSourceState
  })
  const fundingRateHistoryRefresh = createFundingRateHistoryRefreshService({
    isEnabled: positioningEnabled,
    requestHistory: createBinanceFundingRateHistoryClient({ platformFetch: ports.platformFetch }).requestHistory,
    store: fundingRateHistoryStore,
    now: () => new Date().toISOString()
  })
  const openInterestRefresh = createOpenInterestRefreshService({
    isEnabled: positioningEnabled,
    client: createBinanceOpenInterestClient({ platformFetch: ports.platformFetch }),
    store: perpetualPositioningStore,
    now: () => new Date().toISOString()
  })
  // 规则命中只走「ModuleSignal → 信号扫描 → AI 分析 → 一条结论推送」；确认规则不再另发
  // signal.triggered 规则通知（用户 2026-12-27：一个命中只推一条，AI 结论取代规则通知）。
  const fundingRateHistoryWithSignals = fundingRateHistoryRefresh
  const openInterestWithSignals = openInterestRefresh

  /**
   * X4（2026-12-24）：分析读数的三块。premiumIndex 走 cockpitRemote 同一 parser；
   * 清算带只读现有库快照（不现取外网）；分位从既有库序列算（样本不足记缺口）；
   * 距强平带现价用 B1a 标记价读口（失败就不写距离）。
   */
  const queryAnalysisExtras = (input: Readonly<{ asOf: string }>) => queryDerivativesAnalysisExtras({
    premiumIndex: async (asset) => {
      const reading = await cockpitRuntime.remote.binancePremiumIndex({ asset, asOf: input.asOf })
      if (reading === undefined) return { state: 'unavailable' as const }
      return {
        state: 'available' as const,
        value: {
          observedAtMs: reading.observedAtMs,
          ...(reading.nextFundingTimeMs === undefined ? {} : { nextFundingTimeMs: reading.nextFundingTimeMs }),
          ...(reading.estimatedFundingRatePercent8h === undefined ? {} : { estimatedFundingRatePercent8h: reading.estimatedFundingRatePercent8h })
        }
      }
    },
    basis: async (asset) => {
      const basis = await cockpitRuntime.remote.basis({ asset, asOf: input.asOf })
      return basis === undefined ? undefined : { basisRate: basis.basisRate }
    },
    liquidation: async (asset, asOf) => {
      if (futuresCrowdingStore === undefined) return { state: 'unavailable' as const }
      const read = await futuresCrowdingStore.readLiquidation({ asset, asOf, maxAgeMs: 30 * 24 * 60 * 60 * 1_000 })
      if (read.state !== 'available') return read
      return {
        state: 'available' as const,
        value: { collectedBucketMs: read.value.collectedBucketMs, levels: read.value.levels }
      }
    },
    markPrice: async (asset) => {
      const reading = await perpMarkPriceReader.readPerpMarkPrice({ priceBasis: PERP_MARK_PRICE_BASES[asset] })
      return reading.ok ? reading.price : undefined
    },
    openInterestSeries: async (asset, asOf) => {
      const read = await queryOpenInterestHistoryAsync({ asOf, window: '7d', store: perpetualPositioningStore })
      if (read.state !== 'available') return undefined
      return read[asset].map((point) => ({ observedAt: point.observedAt, notionalUsd: point.notionalUsd }))
    },
    fundingSeries: async (asset, asOf) => {
      const read = await fundingRateHistoryStore.read({ asOf, points: 200 })
      if (read.state !== 'available') return undefined
      return read[asset].map((point) => ({ observedAt: point.observedAt, ratePercent: point.ratePercent }))
    },
    ratioSeries: async (asset, asOf) => {
      if (futuresCrowdingStore === undefined) return undefined
      const read = await futuresCrowdingStore.readRatioSeries({ asset, asOf, windowMs: 7 * 24 * 60 * 60 * 1_000 })
      if (read.state !== 'available') return undefined
      return read.value.map((row) => ({ bucketMs: row.bucketMs, topPositions: row.topPositions }))
    }
  }, input.asOf)

  /* X5/X6（2026-12-24）：先行触发信号、日常读数与 15 分钟作业。 */
  const positioningTriggerStore = createPositioningTriggerStateStore(
    join(ports.dataDir, 'positioning-trigger-state.json'))
  const positioningTiersPath = join(ports.dataDir, 'positioning-reading-tiers.json')
  const readPreviousTiers = async (): Promise<PositioningTierSnapshot | undefined> => {
    try {
      const raw = await readFile(positioningTiersPath, 'utf8')
      const parsed = JSON.parse(raw) as { tiers?: PositioningTierSnapshot }
      return parsed.tiers
    } catch {
      return undefined
    }
  }
  const writePreviousTiers = async (tiers: PositioningTierSnapshot, asOf: string): Promise<void> => {
    try {
      await writeFile(positioningTiersPath, JSON.stringify({ asOf, tiers }))
    } catch {
      // 跨档基线写失败只是下一轮重新比一次，不拖垮本轮读数。
    }
  }
  const positioningSignalReads: PositioningSignalReads = {
    buildFacts: async (asOf) => {
      const snapshot = await buildPositioningSnapshot({
        run: {
          id: 'positioning-signals', analysisKind: 'market', triggerKey: 'schedule.positioning.signals',
          queuedAt: asOf, eventGroupId: 'positioning-signals', snapshotId: '', schemaVersion: 1, policyVersion: ''
        } as never,
        now: asOf,
        timeZone: 'UTC',
        getLanguage: async () => 'zh-CN'
      })
      return snapshot.facts
    },
    readPrice4hPct: async (asOf) => {
      type CrossAssetRead = Readonly<{
        queryCrossAssetSnapshot?: (input: Readonly<{ range: '24h'; asOf: string; knowledgeAt: string }>) => Promise<unknown>
      }>
      const marketWatch = ports.readPorts.get<CrossAssetRead>('market-watch')
      if (marketWatch?.queryCrossAssetSnapshot === undefined) return {}
      try {
        const snapshot = await marketWatch.queryCrossAssetSnapshot({ range: '24h', asOf, knowledgeAt: asOf }) as {
          closedReturns?: Record<string, Record<string, { state?: string; value?: unknown }>>
        } | undefined
        const valueOf = (id: string): number | undefined => {
          const metric = snapshot?.closedReturns?.[id]?.['4h']
          return metric !== undefined && (metric.state === 'available' || metric.state === 'closed')
            && typeof metric.value === 'number' && Number.isFinite(metric.value)
            ? metric.value
            : undefined
        }
        const btc = valueOf('btc')
        const eth = valueOf('eth')
        return {
          ...(btc === undefined ? {} : { BTC: btc }),
          ...(eth === undefined ? {} : { ETH: eth })
        }
      } catch {
        return {}
      }
    },
    readOpenInterestChange15mPct: async (asOf) => {
      try {
        const read = await queryOpenInterestHistoryAsync({ asOf, window: '24h', store: perpetualPositioningStore })
        if (read.state !== 'available') return {}
        const out: Partial<Record<'BTC' | 'ETH', number>> = {}
        for (const [key, subject] of [['btc', 'BTC'], ['eth', 'ETH']] as const) {
          const points = read[key]
          const last = points.at(-1)
          const prev = points.at(-2)
          if (last !== undefined && prev !== undefined && prev.notionalUsd > 0) {
            out[subject] = ((last.notionalUsd - prev.notionalUsd) / prev.notionalUsd) * 100
          }
        }
        return out
      } catch {
        return {}
      }
    },
    readRatios: async (asOf) => {
      if (futuresCrowdingStore === undefined) return {}
      const out: Partial<Record<'BTC' | 'ETH', Readonly<{
        topPositions: number
        previousTopPositions?: number
        allAccounts: number
        previousAllAccounts?: number
      }>>> = {}
      for (const [key, subject] of [['btc', 'BTC'], ['eth', 'ETH']] as const) {
        try {
          const read = await futuresCrowdingStore.readRatioSeries({ asset: key, asOf, windowMs: 2 * 60 * 60 * 1_000 })
          if (read.state !== 'available' || read.value.length === 0) continue
          const latest = read.value.at(-1)!
          const previous = read.value.at(-2)
          out[subject] = {
            topPositions: latest.topPositions,
            allAccounts: latest.allAccounts,
            ...(previous === undefined ? {} : {
              previousTopPositions: previous.topPositions,
              previousAllAccounts: previous.allAccounts
            })
          }
        } catch {
          // 单个资产的比值序列读不到：这一条按缺，不拿另一资产顶。
        }
      }
      return out
    }
  }
  const positioningRunner = createPositioningTriggerRunner({
    reads: positioningSignalReads,
    now: () => new Date().toISOString(),
    readPreviousTiers,
    writePreviousTiers,
    signatureStore: positioningTriggerStore,
    requestSettlementAnalysis: (settlementAt) => enqueuePositioningSettlementAnalysis({ settlementAt }),
    ...(log === undefined ? {} : { log })
  })
  const positioningSignalProducer = createPositioningSignalProducer({
    reads: positioningSignalReads,
    now: () => new Date().toISOString(),
    readPreviousTiers,
    signatureStore: positioningTriggerStore
  })
  const readPositionStateCombo = async (): Promise<string | undefined> => {
    const tiers = await readPreviousTiers()
    return tiers === undefined ? undefined : positioningPositionStateComboOf(tiers)
  }
  const positioningSignalSchedule = ports.jobRuntime === undefined
    ? undefined
    : createPositioningSignalSchedule({
        jobRuntime: ports.jobRuntime,
        run: () => positioningRunner.run(),
        isEnabled: positioningEnabled,
        ...(log === undefined ? {} : { log })
      })

  return {
    fundingRateHistoryStore,
    perpetualPositioningStore,
    hasFuturesCrowding: () => true,
    ...(futuresCrowdingSnapshot === undefined ? {} : { queryFuturesCrowdingSnapshot: futuresCrowdingSnapshot }),
    ...(cockpitRuntime.read === undefined ? {} : { queryCockpitReadings: cockpitRuntime.read }),
    ...(cockpitExtrasQuery === undefined ? {} : { queryCockpitExtras: cockpitExtrasQuery }),
    queryLongShortRatio: (input) => futuresCrowding.ratios(input),
    queryLiquidationMapReference: (input) => futuresCrowding.liquidationMap(input),
    queryFootprintDensity: (input) => futuresCrowding.footprint(input),
    perpMarkPriceReader,
    queryAnalysisExtras,
    ...(futuresCrowdingCollector === undefined ? {} : { syncFuturesCrowdingSchedules: () => futuresCrowdingCollector.sync() }),
    positioningSignals: positioningSignalProducer,
    positioningTriggerStateGate: { store: positioningTriggerStore, readPositionStateCombo },
    ...(positioningSignalSchedule === undefined ? {} : { syncPositioningSignalSchedules: () => positioningSignalSchedule.sync() }),
    sourceRefresh: {
      fundingRateHistory: fundingRateHistoryWithSignals,
      openInterest: openInterestWithSignals
    }
  }
}
