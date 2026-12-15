import { join } from 'node:path'

import type { CockpitStore } from '../store/cockpitStore'
import type { FundingRateHistoryStore } from '../store/fundingRateHistoryStore'
import type { FuturesCrowdingStore } from '../store/futuresCrowdingStore'
import type { PerpetualPositioningStore } from '../store/perpetualPositioningStore'
import { cockpitStoragePolicy, createCockpitSqliteStore } from '../store/cockpitStore'
import { createCockpitCollector, type CockpitCollectInput } from './cockpitCollector'
import { createCockpitRemote, type CockpitRemote, type CockpitRemoteRequest } from './cockpitRemote'
import { createCockpitReadDeps } from './cockpitSources'
import { readCockpitReadings, type CockpitReadings } from './readCockpitReadings'

/**
 * 驾驶舱这一条的装配（2026-12-08）：库 → 取数 → 采集 → 读口，一次建好。
 *
 * 单独成文件是因为装配根（`intelligenceModuleRuntimes`）已经到体积上限：
 * 再往里塞四十行，下一个人就得先从里面劈出别的东西才能加一个键。
 *
 * 三件必须写清的行为：
 * - **库打不开不是致命**：记一行警告、退回现取，界面不会因为一个可选能力打不开就整卡不渲染；
 * - **没有库就没有读口**：`store` 打不开时 `read` 为 `undefined`，IPC 那层如实回 `unavailable`；
 * - **采集与读取共用同一份远端**：60 秒缓存只在打开时省额度，采集走的是同一个传输与凭据。
 */
export type CockpitRuntimeInput = Readonly<{
  dataDir: string
  /** 0xRouter 凭据与传输：与合约拥挤度三项共用同一个源项（不各判一套「配没配」）。 */
  apiKey: () => Promise<string>
  request: CockpitRemoteRequest
  positioning?: Pick<PerpetualPositioningStore, 'read'>
  ratioStore?: Pick<FuturesCrowdingStore, 'readRatioSeries' | 'readLiquidation'>
  fundingStore?: Pick<FundingRateHistoryStore, 'read'>
  sentiment?: (input: Readonly<{ asOf: string }>) => Promise<Readonly<{ score: number; asOf: string }> | undefined>
  now?: () => number
  sleep?: (ms: number) => Promise<void>
  log?: (level: 'info' | 'warn', event: string, fields?: Record<string, unknown>) => void
}>

export type CockpitRuntime = Readonly<{
  store?: CockpitStore
  /** 六张表的采集：并进既有 4 小时作业，不新开作业。 */
  collector?: Readonly<{ collect: (input: CockpitCollectInput) => Promise<Readonly<{ written: number }>> }>
  /** 页面的一次读：库优先、缺则现取。没有库时为 `undefined`。 */
  read?: (input: Readonly<{ asOf: string; asset: 'btc' | 'eth' }>) => Promise<CockpitReadings>
  remote: CockpitRemote
}>

export function createCockpitRuntime(input: CockpitRuntimeInput): CockpitRuntime {
  const log = input.log
  let store: CockpitStore | undefined
  try {
    store = createCockpitSqliteStore(join(input.dataDir, cockpitStoragePolicy.databaseFileName))
    const pruned = store.prune(Date.now() - cockpitStoragePolicy.retentionDays * 24 * 60 * 60 * 1_000)
    if (pruned.buckets > 0) log?.('info', 'MI_COCKPIT_PRUNED', pruned)
  } catch (error) {
    // 打不开库不能安静：它会让「库命中零请求」直接失效，退回每次都现取（然后撞 429）。
    log?.('warn', 'MI_COCKPIT_STORE_UNAVAILABLE', { reason: String(error).slice(0, 200) })
    store = undefined
  }

  const remote = createCockpitRemote({
    request: input.request,
    getApiKey: input.apiKey,
    ...(input.now === undefined ? {} : { now: input.now }),
    ...(log === undefined ? {} : {
      log: (entry) => log('warn', entry.marker, {
        endpoint: entry.endpoint, reasonCode: entry.reasonCode,
        ...(entry.detail === undefined ? {} : { detail: entry.detail })
      })
    })
  })

  if (store === undefined) return { remote }

  const collector = createCockpitCollector({
    remote,
    store,
    sleep: input.sleep ?? ((ms) => new Promise<void>((resolve) => { setTimeout(resolve, ms) })),
    ...(input.now === undefined ? {} : { now: input.now }),
    ...(log === undefined ? {} : { log })
  })

  const deps = createCockpitReadDeps({
    store,
    remote,
    ...(input.positioning === undefined ? {} : { positioning: input.positioning }),
    ...(input.ratioStore === undefined ? {} : { ratioStore: input.ratioStore }),
    ...(input.fundingStore === undefined ? {} : { fundingStore: input.fundingStore }),
    ...(input.sentiment === undefined ? {} : { sentiment: input.sentiment })
  })

  return {
    store,
    remote,
    collector,
    read: (request) => readCockpitReadings(request, deps)
  }
}
