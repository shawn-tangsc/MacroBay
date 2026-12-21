/**
 * `retain-market-history` 的保留期目标装配（data-sources 侧）。
 *
 * 这一跑每天剪六个库：市场历史（macro / crossAsset 归 market-watch）、平台分析仓（结论/判定/账本
 * 与调用记录）、舆情库（归 intelligence）、通用原文记录（data-sources）。所有跨能力目标都在**作业
 * 执行/启动时**经 `ports.readPorts.get(...)` 晚取：
 * - `market-watch` 的 `retentionStores()`：返回当前已登记的 `macroStore` / `crossAssetStore` 与缺站原因；
 * - `intelligence` 的 `newsRetentionTarget`：没有留存库时为 `undefined`，这一站跳过而不是当成零行。
 *
 * data-sources 是 common、configure 早于 market-watch / intelligence 的产品装配，所以这里**不在
 * 注册时求值**，也不缓存第一次取到的对象：每次运行都重新取当前目标。`analysis` / `analysisIo`
 * 来自平台统一端口的 `analysisRepository`（延迟代理，运行时可取到已登记的分析仓）；`rawRecords`
 * 仍由产品装配注入它现有的 `rawRecordStore`（保持原接法，等产品存储装配迁走后再删除）。
 */
import type { JobRuntime } from '@platform/jobs'
import type { CapabilityReadPortLookup } from '@platform/capability-registry/runtimePorts'
import type { AnalysisOrchestratorRepository } from '@platform/ai/analysis-run/run/orchestratorRepository'
import { analysisConclusionCutoffIso } from '@platform/ai/analysis-run/retention/analysisConclusionRetention'
import { analysisIoCutoffs, logAnalysisIoRetention } from '@platform/ai/analysis-run/retention/analysisIoRetention'
import { analysisTriggerLedgerCutoffIso } from '@platform/ai/analysis-run/retention/analysisTriggerLedgerRetention'
import { predictionLedgerCutoffIso } from '@platform/ai/analysis-run/retention/predictionLedgerRetention'

import type { RawRecordStore } from '../application/rawRecordStore'
import {
  configuredDataSourcesAnalysisRepository,
  configuredDataSourcesReadPorts
} from '../application/dataSourcesRuntime'
import type { BarRetentionCutoffs } from './barRetention'
import {
  createMarketHistoryRetention,
  marketHistoryRetentionPolicy,
  registerMarketHistoryRetentionJob,
  type MarketHistoryRetentionResult,
  type MarketHistoryRetentionSummary
} from './marketHistoryRetentionJob'
import { createRawRecordRetentionTarget, logRawRecordRetention } from './rawRecordRetention'
import type { RetainedStore } from './retainedStore'

export type RetentionStoreId = keyof typeof marketHistoryRetentionPolicy.stores

/**
 * 一次没剪的那一站与原因。
 *
 * 「缺一节」必须写成一行事实，不能靠「参数是可选」表达：可选参数在调用点看起来和「没有这一站」
 * 一模一样，而静默少剪一处就是 0.4.5「记录只增不减」那个病的形状。所以每一处缺失都进这个列表、
 * 打一行 marker，排障的人从日志就能分清「这次没剪」和「这一站不存在」。
 */
export type RetentionStoreSkip = Readonly<{ store: RetentionStoreId; reason: string }>

/** 跳过那几行：一行 JSON，带 store 与 reason，不带记录内容。 */
export function logRetentionStoreSkip(skip: RetentionStoreSkip): void {
  console.log(JSON.stringify({ marker: 'RETENTION_STORE_SKIPPED', ...skip }))
}

/** market-watch 读口暴露的保留期目标（`retentionStores()` 的返回形状）。 */
type MarketWatchRetentionTarget = Readonly<{
  retention: (cutoffs: BarRetentionCutoffs) => MarketHistoryRetentionResult
  note: (key: string, value: string) => void
}>

type MarketWatchRetentionStores = Readonly<{
  macroStore?: MarketWatchRetentionTarget
  crossAssetStore?: MarketWatchRetentionTarget
  skipReasons?: Readonly<Partial<Record<'macro' | 'crossAsset', string>>>
}>

type MarketWatchRetentionReadPort = Readonly<{
  retentionStores?: () => MarketWatchRetentionStores
}>

type IntelligenceRetentionReadPort = Readonly<{
  newsRetentionTarget?: RetainedStore
}>

export type MarketRetentionResolutionInput = Readonly<{
  readPorts?: CapabilityReadPortLookup
  analysisRepository?: AnalysisOrchestratorRepository
  rawRecordStore?: Pick<RawRecordStore, 'pruneRawRecords'>
  /** 调用记录清理那一行日志的出口；默认 `console.log`，测试可换成收集器。 */
  log?: (line: string) => void
}>

export type MarketRetentionResolution = Readonly<{
  stores: Readonly<Partial<Record<RetentionStoreId, RetainedStore>>>
  skips: readonly RetentionStoreSkip[]
}>

/**
 * 解析这一跑要剪的全部目标；缺失的每一站带原因进 `skips`，不静默少一站。
 *
 * 纯函数，由作业处理器每次运行调用一次——这样晚绑定的读口、平台分析仓与产品注入的原始记录库
 * 都以运行时为准，而不是注册那一刻的快照。
 */
export function resolveMarketRetentionTargets(input: MarketRetentionResolutionInput): MarketRetentionResolution {
  const stores: Partial<Record<RetentionStoreId, RetainedStore>> = {}
  const skips: RetentionStoreSkip[] = []
  const skip = (store: RetentionStoreId, reason?: string): void => {
    skips.push(Object.freeze({ store, reason: reason ?? 'store-unavailable' }))
  }

  const marketWatchPort = input.readPorts?.get<MarketWatchRetentionReadPort>('market-watch')
  const marketWatch = typeof marketWatchPort?.retentionStores === 'function'
    ? marketWatchPort.retentionStores()
    : undefined
  const macro = marketWatch?.macroStore
  if (macro !== undefined) {
    const target = macro
    stores.macro = {
      retention: ({ cutoffs }) => target.retention(cutoffs),
      note: (key, value) => target.note(key, value)
    }
  } else {
    skip('macro', marketWatch?.skipReasons?.macro ?? 'store-unavailable')
  }
  const crossAsset = marketWatch?.crossAssetStore
  if (crossAsset !== undefined) {
    const target = crossAsset
    stores.crossAsset = {
      retention: ({ cutoffs }) => target.retention(cutoffs),
      note: (key, value) => target.note(key, value)
    }
  } else {
    skip('crossAsset', marketWatch?.skipReasons?.crossAsset ?? 'cross-asset-store-unavailable')
  }

  const analysisRepository = input.analysisRepository
  const analysisNote = analysisRepository?.note
  if (
    analysisRepository !== undefined
    && typeof analysisRepository.retention === 'function'
    && typeof analysisNote === 'function'
  ) {
    // The conclusions keep their own window: fourteen days, then the whole graph goes — except the
    // verdicts, which keep theirs (a hundred and eighty days) on the same clock. The signal ledger
    // has a third window (fifteen days) handled inside the same call but in its own transaction, so
    // a failed sweep cannot mark the conclusion store failed. The bar cutoffs are ignored rather
    // than reinterpreted — several policies, one clock.
    const retention = analysisRepository.retention.bind(analysisRepository)
    const note = analysisNote.bind(analysisRepository)
    stores.analysis = {
      retention: ({ atMs }) => ({
        thinned: 0,
        ...retention({
          conclusionCutoffIso: analysisConclusionCutoffIso(atMs),
          ledgerCutoffIso: predictionLedgerCutoffIso(atMs),
          triggerLedgerCutoffIso: analysisTriggerLedgerCutoffIso(atMs)
        })
      }),
      note: (key, value) => note(key, value)
    }
    // 调用记录自己的两站时间（用户 2026-12-13）：判读那六/七问留三十天（详情页的「原始问答」读它们），
    // 其余调用留七天（成功后本来就不存正文）。字节天花板仍是同一份兜底。这里失败写
    // `analysis-io.retention.lastFailureCode`，不会把 `analysis.retention.lastFailureCode` 一起写脏——
    // 两个站分开正是为了这个。
    const analysisIo = analysisRepository.analysisIo
    if (analysisIo !== undefined && typeof analysisIo.retention === 'function') {
      const ioRetention = analysisIo.retention.bind(analysisIo)
      stores.analysisIo = {
        retention: ({ atMs }) => {
          const cutoffs = analysisIoCutoffs(atMs)
          const result = ioRetention({
            interpretationCutoffIso: cutoffs.interpretation,
            otherCutoffIso: cutoffs.other
          })
          logAnalysisIoRetention({ ...result, cutoffs, ...(input.log === undefined ? {} : { log: input.log }) })
          return { thinned: 0, ...result }
        },
        note: (key, value) => note(key, value)
      }
    } else {
      skip('analysisIo')
    }
  } else {
    // 同一个仓储装着结论与调用记录两串时间，缺了它两站都没剪：一行说清是哪两站。
    skip('analysis')
    skip('analysisIo')
  }

  // The news store keeps its own two windows (30 days of bodies, 365 of judgments) on this same
  // clock. It joins this job rather than owning a timer of its own: one daily pass, one startup
  // look, and a store whose database failed to open is simply absent from the pass.
  const intelligencePort = input.readPorts?.get<IntelligenceRetentionReadPort>('intelligence')
  const newsTarget = intelligencePort?.newsRetentionTarget
  if (newsTarget !== undefined) stores.news = newsTarget
  else skip('news')

  // 原始记录（json 元数据 + 内容寻址原文）是这一跑的最后一段：7 天轮转、孤儿每次顺手回收。
  // 它也一样没有自己的时间：不接上就是「只增不减」，接上一跑就够。
  if (input.rawRecordStore !== undefined) {
    stores.rawRecords = createRawRecordRetentionTarget(input.rawRecordStore, logRawRecordRetention)
  } else {
    skip('rawRecords')
  }

  return Object.freeze({ stores: Object.freeze(stores), skips: Object.freeze(skips) })
}

export type LateBoundMarketRetentionInput = Readonly<{
  /** 晚取：configure 时 data-sources 早于 market-watch / intelligence 的产品装配。 */
  readPorts: () => CapabilityReadPortLookup | undefined
  analysisRepository: () => AnalysisOrchestratorRepository | undefined
  rawRecordStore: () => Pick<RawRecordStore, 'pruneRawRecords'> | undefined
  /** 跳过那几行的出口；默认写日志，测试可换成收集器。 */
  reportSkip?: (skip: RetentionStoreSkip) => void
  /** 调用记录清理那一行日志的出口；默认 `console.log`，测试可换成收集器。 */
  log?: (line: string) => void
  now?: () => number
}>

/**
 * 每次运行先晚取目标、报告缺站，再跑这一遍剪除。
 *
 * 取目标放在 `run` 里而不是构造时：`registerMarketHistoryRetentionJob` 在启动时也会入队一次，
 * 那一次正是「首跑把积压剪掉」的机会，取到的必须是当时已经接好的 store 与读口。
 */
export function createLateBoundMarketHistoryRetention(
  input: LateBoundMarketRetentionInput
): Readonly<{ run: (atMs?: number) => Promise<MarketHistoryRetentionSummary> }> {
  const report = input.reportSkip ?? logRetentionStoreSkip
  return {
    async run(atMs?: number): Promise<MarketHistoryRetentionSummary> {
      const readPorts = input.readPorts()
      const analysisRepository = input.analysisRepository()
      const rawRecordStore = input.rawRecordStore()
      const resolved = resolveMarketRetentionTargets({
        ...(readPorts === undefined ? {} : { readPorts }),
        ...(analysisRepository === undefined ? {} : { analysisRepository }),
        ...(rawRecordStore === undefined ? {} : { rawRecordStore }),
        ...(input.log === undefined ? {} : { log: input.log })
      })
      for (const skip of resolved.skips) report(skip)
      return createMarketHistoryRetention({
        stores: resolved.stores,
        ...(input.now === undefined ? {} : { now: input.now })
      }).run(atMs)
    }
  }
}

export type RegisterMarketRetentionInput = Readonly<{
  jobRuntime: JobRuntime
  /** 产品装配注入的现有原始记录库（保持原接法）；不传则这一站跳过。 */
  rawRecordStore?: Pick<RawRecordStore, 'pruneRawRecords'>
  /** 跳过那几行的出口；默认写日志，测试可换成收集器。 */
  reportSkip?: (skip: RetentionStoreSkip) => void
  /** 调用记录清理那一行日志的出口；默认 `console.log`，测试可换成收集器。 */
  log?: (line: string) => void
}>

/**
 * 注册每日保留期作业（`retain-market-history`）。
 *
 * 目标全部晚取：market-watch / intelligence 经 `configureDataSourcesRuntime` 收到的统一端口
 * `readPorts`，平台分析仓取统一端口的 `analysisRepository`；`rawRecordStore` 仍由产品装配传入。
 */
export function registerMarketRetention(input: RegisterMarketRetentionInput): void {
  const runner = createLateBoundMarketHistoryRetention({
    readPorts: configuredDataSourcesReadPorts,
    analysisRepository: configuredDataSourcesAnalysisRepository,
    rawRecordStore: () => input.rawRecordStore,
    ...(input.reportSkip === undefined ? {} : { reportSkip: input.reportSkip }),
    ...(input.log === undefined ? {} : { log: input.log })
  })
  registerMarketHistoryRetentionJob(input.jobRuntime, runner.run)
}
