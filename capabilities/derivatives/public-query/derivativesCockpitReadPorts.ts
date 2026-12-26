import type { CockpitReadings } from '../cockpit/readCockpitReadings'
import type { CockpitExtrasPayload, CockpitExtraSegment } from '../cockpit/cockpitExtrasRead'
import type { FootprintDensityResult } from '../contracts/footprintDensity'
import type { LongShortRatioResult } from '../contracts/longShortRatio'
import type {
  DerivativesCockpitReadUnavailable,
  ExchangeLiquidationBar
} from '../contracts/cockpitFacts'

/**
 * 驾驶舱读口的进程内薄包装（2026-12-26，酉鸡 B10/B11）。
 *
 * 实现、存储与「库命中零请求、缺则现取」都在 `cockpit/` 里，这里只做三件事：
 * - 把既有 IPC 读口按统一形状暴露给别的能力（manifest `readPorts` → 本包 `derivativesReadPorts`）；
 * - 失败/抛错/资产不符一律翻成显式 unavailable（不伪造空读数、不串读数）；
 * - `readLiquidationBars` 只取 `cockpitExtras.liquidationBars`（交易所真实强平、只读库），
 *   永远不碰估算清算带 `queryAnalysisExtras.liquidationBands`。
 *
 * 不做第二份计算：值、时间与分段状态原样来自 `readCockpitReadings` / `readCockpitExtras`。
 */
export type DerivativesCockpitAssetInput = Readonly<{ asset: 'btc' | 'eth'; asOf: string }>

export type DerivativesCockpitReadPorts = Readonly<{
  /** 整份驾驶舱读数（含净头寸 netPosition、24h 实际爆仓 liquidation、跨所费率差 fundingArbitrage）。 */
  readCockpitReadings: (input: DerivativesCockpitAssetInput) => Promise<CockpitReadings | DerivativesCockpitReadUnavailable>
  /** 抽屉三块（含 48 小时交易所真实强平桶 liquidationBars）；只读库、零网络。 */
  readCockpitExtras: (input: DerivativesCockpitAssetInput) => Promise<CockpitExtrasPayload | DerivativesCockpitReadUnavailable>
  /** 窄口：只取 extras 的交易所真实强平 1 小时桶，供酉鸡爆仓图与盘中 R5 使用。 */
  readLiquidationBars: (
    input: DerivativesCockpitAssetInput
  ) => Promise<CockpitExtraSegment<readonly ExchangeLiquidationBar[]>>
  /** Binance 单所三条多空比 1 小时序列（7 天）。 */
  queryLongShortRatio: (input: DerivativesCockpitAssetInput) => Promise<LongShortRatioResult>
  /** 7 天足迹价格档（主动买卖量，base 币）。 */
  queryFootprintDensity: (input: DerivativesCockpitAssetInput) => Promise<FootprintDensityResult>
}>

/** `readCockpitReadings` / `readCockpitExtras` 的最小依赖（既有 IPC 读口服务或产品注入的同形实现）。 */
export type DerivativesCockpitReadPortDeps = Readonly<{
  queryCockpitReadings?: (input: DerivativesCockpitAssetInput) => Promise<unknown>
  queryCockpitExtras?: (input: DerivativesCockpitAssetInput) => Promise<unknown>
  queryLongShortRatio?: (input: DerivativesCockpitAssetInput) => Promise<LongShortRatioResult>
  queryFootprintDensity?: (input: DerivativesCockpitAssetInput) => Promise<FootprintDensityResult>
}>

const FAILURE = Object.freeze({
  readings: 'cockpit-readings-query-unavailable',
  extras: 'cockpit-extras-query-unavailable',
  ratio: 'long-short-ratio-query-unavailable',
  footprint: 'footprint-density-query-unavailable'
})

function unavailable(failureCode: string): DerivativesCockpitReadUnavailable {
  return Object.freeze({ state: 'unavailable', failureCode })
}

function unavailableSegment(asOf: string, failureCode: string) {
  return Object.freeze({ state: 'unavailable' as const, asOf, failureCode })
}

function unavailableRatio(failureCode: string): LongShortRatioResult {
  return Object.freeze({ state: 'unavailable', failureCode: failureCode as 'long-short-ratio-query-unavailable' })
}

function unavailableFootprint(failureCode: string): FootprintDensityResult {
  return Object.freeze({ state: 'unavailable', failureCode: failureCode as 'footprint-density-query-unavailable' })
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function isReadUnavailable(value: unknown): value is DerivativesCockpitReadUnavailable {
  return isRecord(value) && value.state === 'unavailable' && typeof value.failureCode === 'string'
}

/** 只看形状与资产归属；不补字段、不改值。 */
function acceptsReadings(value: unknown, input: DerivativesCockpitAssetInput): value is CockpitReadings {
  if (!isRecord(value) || value.asset !== input.asset || value.asOf !== input.asOf) return false
  return isRecord(value.netPosition) && isRecord(value.liquidation) && isRecord(value.fundingArbitrage)
}

function acceptsExtras(value: unknown, input: DerivativesCockpitAssetInput): value is CockpitExtrasPayload {
  if (!isRecord(value) || value.asset !== input.asset || value.asOf !== input.asOf) return false
  if (!isRecord(value.liquidationBars) || typeof value.liquidationBars.state !== 'string') return false
  return isRecord(value.liquidationOrders) && isRecord(value.whale)
}

async function readReadings(
  deps: DerivativesCockpitReadPortDeps,
  input: DerivativesCockpitAssetInput
): Promise<CockpitReadings | DerivativesCockpitReadUnavailable> {
  if (deps.queryCockpitReadings === undefined) return unavailable(FAILURE.readings)
  try {
    const raw = await deps.queryCockpitReadings(input)
    if (isReadUnavailable(raw)) return unavailable(raw.failureCode)
    return acceptsReadings(raw, input) ? raw : unavailable(FAILURE.readings)
  } catch {
    return unavailable(FAILURE.readings)
  }
}

async function readExtras(
  deps: DerivativesCockpitReadPortDeps,
  input: DerivativesCockpitAssetInput
): Promise<CockpitExtrasPayload | DerivativesCockpitReadUnavailable> {
  if (deps.queryCockpitExtras === undefined) return unavailable(FAILURE.extras)
  try {
    const raw = await deps.queryCockpitExtras(input)
    if (isReadUnavailable(raw)) return unavailable(raw.failureCode)
    return acceptsExtras(raw, input) ? raw : unavailable(FAILURE.extras)
  } catch {
    return unavailable(FAILURE.extras)
  }
}

async function readRatio(
  deps: DerivativesCockpitReadPortDeps,
  input: DerivativesCockpitAssetInput
): Promise<LongShortRatioResult> {
  if (deps.queryLongShortRatio === undefined) return unavailableRatio(FAILURE.ratio)
  try {
    const raw = await deps.queryLongShortRatio(input)
    if (!isRecord(raw) || typeof raw.state !== 'string') return unavailableRatio(FAILURE.ratio)
    if (raw.state === 'unavailable') {
      return unavailableRatio(raw.failureCode === 'futures-crowding-rate-limited' ? raw.failureCode : FAILURE.ratio)
    }
    if (raw.state === 'empty') return raw
    if (raw.state === 'available' && raw.asset === input.asset) return raw
    return unavailableRatio(FAILURE.ratio)
  } catch {
    return unavailableRatio(FAILURE.ratio)
  }
}

async function readFootprint(
  deps: DerivativesCockpitReadPortDeps,
  input: DerivativesCockpitAssetInput
): Promise<FootprintDensityResult> {
  if (deps.queryFootprintDensity === undefined) return unavailableFootprint(FAILURE.footprint)
  try {
    const raw = await deps.queryFootprintDensity(input)
    if (!isRecord(raw) || typeof raw.state !== 'string') return unavailableFootprint(FAILURE.footprint)
    if (raw.state === 'unavailable') {
      return unavailableFootprint(raw.failureCode === 'futures-crowding-rate-limited' ? raw.failureCode : FAILURE.footprint)
    }
    if (raw.state === 'empty' || raw.state === 'available') return raw
    return unavailableFootprint(FAILURE.footprint)
  } catch {
    return unavailableFootprint(FAILURE.footprint)
  }
}

export function createDerivativesCockpitReadPorts(
  deps: DerivativesCockpitReadPortDeps = {}
): DerivativesCockpitReadPorts {
  return Object.freeze({
    readCockpitReadings: (input) => readReadings(deps, input),
    readCockpitExtras: (input) => readExtras(deps, input),
    readLiquidationBars: async (input) => {
      const extras = await readExtras(deps, input)
      if (isReadUnavailable(extras)) return unavailableSegment(input.asOf, extras.failureCode)
      if (!isRecord(extras) || !isRecord(extras.liquidationBars) || typeof extras.liquidationBars.state !== 'string') {
        return unavailableSegment(input.asOf, FAILURE.extras)
      }
      const bars = extras.liquidationBars
      return bars
    },
    queryLongShortRatio: (input) => readRatio(deps, input),
    queryFootprintDensity: (input) => readFootprint(deps, input)
  })
}
