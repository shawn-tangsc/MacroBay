import { INTELLIGENCE_PUBLIC_QUERY_METHODS } from '../../../contracts/intelligencePublicQueryMethods'
import {
  isLongShortRatioPoint,
  longShortRatioPolicy,
  type LongShortRatioResult,
  type LongShortRatioSeriesId
} from '../../../contracts/longShortRatio'
import {
  isLiquidationMapLevels,
  liquidationMapReferencePolicy,
  type LiquidationMapReferenceResult
} from '../../../contracts/liquidationMapReference'
import { coversWindow, footprintDensityPolicy, isFootprintBands, type FootprintDensityResult } from '../../../contracts/footprintDensity'

/**
 * 合约拥挤度三项的渲染层读口（2026-12-07）。
 *
 * 与 `intelligenceFundingRateHistoryClient` 同一条写法：**只接受 exact-key 形状**，多一个键、
 * 少一个键、`asOf` 对不上都退回 `unavailable`——渲染层永远不猜「大概是这份数」。
 * 三个方法各自一个三态出口；`hidden`（未配置 / 关掉）不在这里判，它属于 `futuresCrowdingRowState`。
 */
export type FuturesCrowdingClientAsset = 'btc' | 'eth'

type Invoke = (product: string, method: string, payload: unknown) => Promise<unknown>

/** `invoke` 回的是一段 JSON；形状校验前先当成未知记录看。 */
type Wire = Record<string, unknown>

function invoke(): Invoke | undefined {
  const platform = (globalThis as { window?: { platform?: { products?: { invoke?: Invoke } } } }).window?.platform
  return platform?.products?.invoke
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/** 键集必须完全等于给定集合，顺序无关。 */
function isExact(value: unknown, keys: readonly string[]): boolean {
  if (!isRecord(value)) return false
  const actual = Object.keys(value).sort()
  const expected = [...keys].sort()
  return actual.length === expected.length && actual.every((key, index) => key === expected[index])
}

function isCanonicalInstant(value: unknown): value is string {
  if (typeof value !== 'string') return false
  const parsed = Date.parse(value)
  return Number.isFinite(parsed) && new Date(parsed).toISOString() === value
}

const ratioUnavailable: LongShortRatioResult = { state: 'unavailable', failureCode: longShortRatioPolicy.unavailableFailureCode }
const mapUnavailable: LiquidationMapReferenceResult = { state: 'unavailable', failureCode: liquidationMapReferencePolicy.unavailableFailureCode }
const footprintUnavailable: FootprintDensityResult = { state: 'unavailable', failureCode: footprintDensityPolicy.unavailableFailureCode }

function readSeries(value: unknown): readonly { observedAt: string; ratio: number }[] | undefined {
  if (!Array.isArray(value) || value.length === 0) return undefined
  const points: { observedAt: string; ratio: number }[] = []
  for (const entry of value) {
    if (!isLongShortRatioPoint(entry)) return undefined
    points.push({ observedAt: entry.observedAt, ratio: entry.ratio })
  }
  return points
}

export const intelligenceFuturesCrowdingClient = {
  async queryLongShortRatio(input: Readonly<{ asOf: string; asset: FuturesCrowdingClientAsset }>): Promise<LongShortRatioResult> {
    if (!isCanonicalInstant(input.asOf)) return ratioUnavailable
    try {
      const call = invoke()
      if (call === undefined) return ratioUnavailable
      const raw = await call('market-intelligence', INTELLIGENCE_PUBLIC_QUERY_METHODS.queryLongShortRatio, input)
      if (!isRecord(raw)) return ratioUnavailable
      const value: Wire = raw
      if (isExact(value, ['state', 'asOf']) && value.state === 'empty' && value.asOf === input.asOf) {
        return { state: 'empty', asOf: input.asOf }
      }
      if (isExact(value, ['state', 'failureCode']) && value.state === 'unavailable'
        && value.failureCode === longShortRatioPolicy.rateLimitedFailureCode) {
        // 被限流：原样把码交给渲染层，界面据此说「被限流，稍后自动重试」而不是「没读到」。
        return { state: 'unavailable' as const, failureCode: longShortRatioPolicy.rateLimitedFailureCode }
      }
      if (isExact(value, ['state', 'failureCode']) && value.state === 'unavailable'
        && value.failureCode === longShortRatioPolicy.unavailableFailureCode) return ratioUnavailable
      if (!isExact(value, ['state', 'asOf', 'asset', 'barMs', 'windowMs', 'points'])) return ratioUnavailable
      if (value.state !== 'available' || value.asOf !== input.asOf || value.asset !== input.asset) return ratioUnavailable
      if (!isRecord(value.points)) return ratioUnavailable
      const series: Partial<Record<LongShortRatioSeriesId, readonly { observedAt: string; ratio: number }[]>> = {}
      for (const id of longShortRatioPolicy.series) {
        const points = readSeries(value.points[id])
        if (points === undefined) return ratioUnavailable
        series[id] = points
      }
      return {
        state: 'available',
        asOf: input.asOf,
        asset: input.asset,
        barMs: longShortRatioPolicy.barMs,
        windowMs: longShortRatioPolicy.windowMs,
        points: series as Record<LongShortRatioSeriesId, readonly { observedAt: string; ratio: number }[]>
      }
    } catch {
      return ratioUnavailable
    }
  },

  async queryLiquidationMapReference(input: Readonly<{ asOf: string; asset: FuturesCrowdingClientAsset }>): Promise<LiquidationMapReferenceResult> {
    if (!isCanonicalInstant(input.asOf)) return mapUnavailable
    try {
      const call = invoke()
      if (call === undefined) return mapUnavailable
      const raw = await call('market-intelligence', INTELLIGENCE_PUBLIC_QUERY_METHODS.queryLiquidationMapReference, input)
      if (!isRecord(raw)) return mapUnavailable
      const value: Wire = raw
      if (isExact(value, ['state', 'asOf']) && value.state === 'empty' && value.asOf === input.asOf) {
        return { state: 'empty', asOf: input.asOf }
      }
      if (isExact(value, ['state', 'failureCode']) && value.state === 'unavailable'
        && value.failureCode === liquidationMapReferencePolicy.rateLimitedFailureCode) {
        // 被限流：原样把码交给渲染层，界面据此说「被限流，稍后自动重试」而不是「没读到」。
        return { state: 'unavailable' as const, failureCode: liquidationMapReferencePolicy.rateLimitedFailureCode }
      }
      if (isExact(value, ['state', 'failureCode']) && value.state === 'unavailable'
        && value.failureCode === liquidationMapReferencePolicy.unavailableFailureCode) return mapUnavailable
      if (!isExact(value, ['state', 'asOf', 'asset', 'lastPrice', 'rangeLow', 'rangeHigh', 'notionalUnit', 'estimated', 'levels'])) {
        return mapUnavailable
      }
      if (value.state !== 'available' || value.asOf !== input.asOf || value.asset !== input.asset) return mapUnavailable
      if (value.notionalUnit !== 'usd' || value.estimated !== true) return mapUnavailable
      if (!isLiquidationMapLevels(value.levels)) return mapUnavailable
      return {
        state: 'available',
        asOf: input.asOf,
        asset: input.asset,
        lastPrice: value.lastPrice as number,
        rangeLow: value.rangeLow as number,
        rangeHigh: value.rangeHigh as number,
        notionalUnit: 'usd',
        estimated: true,
        levels: value.levels
      }
    } catch {
      return mapUnavailable
    }
  },

  async queryFootprintDensity(input: Readonly<{ asOf: string; asset: FuturesCrowdingClientAsset }>): Promise<FootprintDensityResult> {
    if (!isCanonicalInstant(input.asOf)) return footprintUnavailable
    try {
      const call = invoke()
      if (call === undefined) return footprintUnavailable
      const raw = await call('market-intelligence', INTELLIGENCE_PUBLIC_QUERY_METHODS.queryFootprintDensity, input)
      if (!isRecord(raw)) return footprintUnavailable
      const value: Wire = raw
      if (isExact(value, ['state', 'asOf']) && value.state === 'empty' && value.asOf === input.asOf) {
        return { state: 'empty', asOf: input.asOf }
      }
      if (isExact(value, ['state', 'failureCode']) && value.state === 'unavailable'
        && value.failureCode === footprintDensityPolicy.rateLimitedFailureCode) {
        // 被限流：原样把码交给渲染层，界面据此说「被限流，稍后自动重试」而不是「没读到」。
        return { state: 'unavailable' as const, failureCode: footprintDensityPolicy.rateLimitedFailureCode }
      }
      if (isExact(value, ['state', 'failureCode']) && value.state === 'unavailable'
        && value.failureCode === footprintDensityPolicy.unavailableFailureCode) return footprintUnavailable
      if (!isExact(value, ['state', 'asOf', 'windowMs', 'barMs', 'bars', 'bands'])) return footprintUnavailable
      if (value.state !== 'available' || value.asOf !== input.asOf) return footprintUnavailable
      // 覆盖不满就是读不到：行头写「近 7 天」时图上必须真有 7 天（与采集端同一条不变式）。
      if (!coversWindow({
        bars: value.bars as number,
        barMs: value.barMs as number,
        windowMs: value.windowMs as number
      })) return footprintUnavailable
      if (!isRecord(value.bands)) return footprintUnavailable
      if (!isFootprintBands(value.bands.btc) || !isFootprintBands(value.bands.eth)) return footprintUnavailable
      return {
        state: 'available',
        asOf: input.asOf,
        windowMs: value.windowMs as number,
        barMs: value.barMs as number,
        bars: value.bars as number,
        bands: { btc: value.bands.btc, eth: value.bands.eth }
      }
    } catch {
      return footprintUnavailable
    }
  }
}
