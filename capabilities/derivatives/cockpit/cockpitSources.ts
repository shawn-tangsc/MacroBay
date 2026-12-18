import { volatilityPolicy } from './cockpitDials'
import type { CockpitReadDeps } from './readCockpitReadings'
import { cockpitRemotePolicy, type CockpitRemote } from './cockpitRemote'
import type { CockpitStore } from '../store/cockpitStore'
import type { FundingRateHistoryStore } from '../store/fundingRateHistoryStore'
import type { FuturesCrowdingStore } from '../store/futuresCrowdingStore'
import type { PerpetualPositioningStore } from '../store/perpetualPositioningStore'

/**
 * 把散在各处的读口拼成驾驶舱那一份 `CockpitReadDeps`（2026-12-08）。
 *
 * 分工只有一条：**能零请求读到的，一律读库**。
 * - 现价与 15 分钟收盘价来自持仓采集写下的 `perpetual_positioning_15m`（采集时刻价，不另发现价请求）；
 * - 多空比来自合约拥挤度那张表（币安直连已经在采）；
 * - 净头寸 / 爆仓额 / 痛点 / 鲸鱼来自驾驶舱六张表，库里没有才现取一次；
 * - 基差、跨所费率、当期费率是快照，打开时现取、不落库。
 *
 * 任何一处缺件都回 `undefined`，由读口翻成 `unavailable`：这里不编数、也不拿旧数冒充新数。
 */
export const cockpitSourcesPolicy = Object.freeze({
  /** 15 分钟收盘价要 96 个收益 → 97 个收盘价。 */
  closeBars: volatilityPolicy.expectedBars + 1,
  /** 现价只用最新一根（采集时刻价）。 */
  markPriceBars: 1,
  /** 多空比读 24 小时窗口：驾驶舱只要末桶那三个数。 */
  ratioWindowMs: 24 * 60 * 60 * 1_000,
  /** 持仓名义额：末根 + 96 根之前（24 小时）= 97 根。 */
  oiBars: volatilityPolicy.expectedBars + 1
})

/** 清算地图允许的旧度：采集 4 小时一轮，给到 8 小时；再旧就整段读不到（旧数标不出真假不如不给）。 */
export const cockpitLiquidationMaxAgeMs = 8 * 60 * 60 * 1_000

export type CockpitSourceDeps = Readonly<{
  store: CockpitStore
  remote: CockpitRemote
  /** 币安采集写下的 15 分钟桶（现价与收盘价）。 */
  positioning?: Pick<PerpetualPositioningStore, 'read'>
  /** 合约拥挤度那张表（多空比三条 + 清算地图档位）。 */
  ratioStore?: Pick<FuturesCrowdingStore, 'readRatioSeries' | 'readLiquidation'>
  /** 恐惧贪婪：日频、36 小时新鲜度，走既有库。 */
  sentiment?: (input: Readonly<{ asOf: string }>) => Promise<Readonly<{ score: number; asOf: string }> | undefined>
  /** 0xRouter 的费率历史：币安当期费率的备源（现价费率那条直连失败时用）。 */
  fundingStore?: Pick<FundingRateHistoryStore, 'read'>
}>

export function createCockpitReadDeps(deps: CockpitSourceDeps): CockpitReadDeps {
  const { remote } = deps

  return {
    store: deps.store,

    ratioSeries: async ({ asset, asOf }) => {
      if (deps.ratioStore === undefined) return { state: 'unavailable' as const }
      const read = await deps.ratioStore.readRatioSeries({ asset, asOf, windowMs: cockpitSourcesPolicy.ratioWindowMs })
      if (read.state !== 'available') return { state: read.state }
      const points = {
        topPositions: [] as { observedAt: string; ratio: number }[],
        topAccounts: [] as { observedAt: string; ratio: number }[],
        allAccounts: [] as { observedAt: string; ratio: number }[]
      }
      for (const bucket of read.value) {
        const observedAt = new Date(bucket.bucketMs).toISOString()
        points.topPositions.push({ observedAt, ratio: bucket.topPositions })
        points.topAccounts.push({ observedAt, ratio: bucket.topAccounts })
        points.allAccounts.push({ observedAt, ratio: bucket.allAccounts })
      }
      if (points.topPositions.length === 0) return { state: 'empty' as const }
      return { state: 'available' as const, points }
    },

    remote: {
      netPosition: ({ asset, asOf }) => remote.netPosition({ asset, asOf }),
      liquidationBuckets: ({ asset, asOf }) => remote.liquidationBuckets({ asset, asOf }),
      /** 读口只要两条价位 + 窗口名：金额与风险留给采集那六张表，界面这一级不重复搬。 */
      maxPain: async ({ asset, asOf }) => {
        const read = await remote.maxPain({ asset, asOf })
        return read === undefined
          ? undefined
          : { maxLongPrice: read.maxLongPrice, maxShortPrice: read.maxShortPrice, range: cockpitRemotePolicy.maxPainRange }
      },
      whale: ({ asset, asOf }) => remote.whale({ asset, asOf }),
      basis: ({ asset, asOf }) => remote.basis({ asset, asOf }),
      arbitrage: ({ asset, asOf }) => remote.arbitrage({ asset, asOf }),
      /** 当期费率：币安直连；没取到就退到已采集的费率历史末点（仍是同一个数，只是旧）。 */
      binanceFundingPercent8h: async ({ asset, asOf }) => {
        const live = await remote.binanceFundingPercent8h({ asset, asOf })
        if (live !== undefined) return live
        if (deps.fundingStore === undefined) return undefined
        try {
          const read = await deps.fundingStore.read({ asOf, points: 1 })
          if (read.state !== 'available') return undefined
          return read[asset].at(-1)?.ratePercent
        } catch { return undefined }
      },

      /** 现价：持仓采集写下的最新一根收盘价，零请求。 */
      markPrice: async ({ asset, asOf }) => {
        const latest = await latestCloses(deps.positioning, asset, asOf, cockpitSourcesPolicy.markPriceBars)
        return latest.at(-1)
      },

      /** 24 小时 15 分钟收盘价：同一张表，97 根。 */
      closes15m: ({ asset, asOf }) => closesWithin(deps.positioning, asset, asOf),

      /** 清算地图档位：既有 4 小时快照，过期也给（读数自带 stale，界面自己标）。 */
      liquidationLevels: async ({ asset, asOf }) => {
        if (deps.ratioStore === undefined) return undefined
        try {
          const read = await deps.ratioStore.readLiquidation({
            asset, asOf, maxAgeMs: cockpitLiquidationMaxAgeMs
          })
          if (read.state !== 'available') return undefined
          return read.value.levels
        } catch { return undefined }
      },

      /** 持仓名义额：同一张 15 分钟表的末根与 24 小时前那根。 */
      openInterest: async ({ asset, asOf }) => {
        if (deps.positioning === undefined) return undefined
        try {
          const read = await deps.positioning.read({ asOf, bars: cockpitSourcesPolicy.oiBars })
          if (read.state !== 'available') return undefined
          const bars = read[asset].filter((bar) => bar.notionalUsd > 0)
          const latest = bars.at(-1)
          // 24 小时前那一根：96 根 15 分钟之前；不够 97 根就不出变化率（不拿半天冒充一天）。
          const ago = bars.at(-cockpitSourcesPolicy.oiBars)
          if (latest === undefined || ago === undefined) return undefined
          return { notionalUsd: latest.notionalUsd, ago24hUsd: ago.notionalUsd }
        } catch { return undefined }
      },

      sentiment: async ({ asOf }) => {
        if (deps.sentiment === undefined) return undefined
        try { return await deps.sentiment({ asOf }) } catch { return undefined }
      }
    }
  }
}

async function latestCloses(
  store: Pick<PerpetualPositioningStore, 'read'> | undefined,
  asset: 'btc' | 'eth',
  asOf: string,
  bars: number
): Promise<readonly number[]> {
  if (store === undefined) return []
  try {
    const read = await store.read({ asOf, bars })
    if (read.state !== 'available') return []
    return read[asset]
      .map((bar) => bar.closePrice)
      .filter((price): price is number => typeof price === 'number' && Number.isFinite(price) && price > 0)
  } catch { return [] }
}

async function closesWithin(
  store: Pick<PerpetualPositioningStore, 'read'> | undefined,
  asset: 'btc' | 'eth',
  asOf: string
): Promise<readonly number[] | undefined> {
  const closes = await latestCloses(store, asset, asOf, cockpitSourcesPolicy.closeBars)
  // 0 根是「确实没有」（读口翻 empty）；缺件是「读不到」，两者不许合并成同一个空数组。
  if (closes.length === 0) return store === undefined ? undefined : closes
  return closes
}
