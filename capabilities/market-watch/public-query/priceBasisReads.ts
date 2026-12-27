import type { CryptoSpotPriceBasis, PriceBasis } from '@capabilities/shared-contracts'

import {
  missingUtcDayCloseSigma, utcDayCloseSigmaWindow
} from '../cross-asset/utcDayCloseSigma'
import {
  PRICE_BASIS_SIGMA_POLICY,
  type PriceBasisInstrument, type PriceBasisReadFailureReason, type PriceBasisReadInput,
  type PriceBasisRange, type PriceBasisSeriesInput, type PriceBasisSnapshotReading,
  type PriceBasisVolumeSummary, type PriceSeriesReading, type UtcDayCloseSigmaReading
} from '../contracts/priceBasisSeriesContracts'
import {
  createCryptoSpotSeriesReader,
  type CryptoSpotSeriesInput, type CryptoSpotSeriesReader, type CryptoSpotSeriesResult
} from '../market-candles/cryptoSpotSeriesReading'
import { cryptoSpotBasisFailure } from '../market-candles/cryptoSpotPriceReading'
import {
  buildPriceSeriesReading, priceSeriesWindow, sigma20dFromHourlyBars, spotSymbolOf, volumeSummaryOf
} from '../market-candles/priceBasisSeries'

/**
 * 酉鸡新档的价格基读口（2026-12-26）：现货 24h/7d 价格序列 + 已发生 24h/7d 高低 + 21 根 UTC
 * 日收盘 → σ + 成交量。保留给 market-open 的唯一公开入口，主进程/平台经 `marketWatchReadPorts`
 * 取；只读 `binance-spot-market`，不新源、不新采集。
 *
 * 价格基按共享币种配置（`event-trade` 的 `priceBasisFor`，缺省现货）；永续基要的是永续标记价
 * 序列（归戌狗），本包不拿 fapi 合约价冒充，返回 `price-basis-unsupported`。
 */
let configuredReader: Pick<CryptoSpotSeriesReader, 'readSeries'> | undefined

export function configureCryptoSpotSeriesReads(reader: Pick<CryptoSpotSeriesReader, 'readSeries'> | undefined): void {
  configuredReader = reader
}

/**
 * 装配期一次建好现货序列读手（与 `readCryptoSpotPriceAt` 同一份 profile store / platformFetch）；
 * `profileStore` 缺席按未接线处理，不抛也不假装有数。
 */
export function configureCryptoSpotSeriesReadsFromProfiles(input: Readonly<{
  profileStore: Readonly<{ resolveProfile: (sourceId: string) => Promise<{ enabled?: boolean }> }> | undefined
  fetch?: typeof fetch
}>): void {
  configureCryptoSpotSeriesReads(input.profileStore === undefined
    ? undefined
    : createCryptoSpotSeriesReader({
      profileStore: input.profileStore,
      ...(input.fetch === undefined ? {} : { fetch: input.fetch })
    }))
}

export function cryptoSpotSeriesReadsConfigured(): boolean {
  return configuredReader !== undefined
}

function defaultSpotBasis(instrument: PriceBasisInstrument): CryptoSpotPriceBasis {
  return Object.freeze({
    market: 'crypto-spot',
    instrument,
    sourceId: 'binance-spot-market',
    venue: 'binance-spot',
    symbol: spotSymbolOf(instrument),
    quoteCurrency: 'USDT'
  })
}

function spotBasisOf(input: Readonly<{ instrument: PriceBasisInstrument; priceBasis?: PriceBasis }>):
  | Readonly<{ ok: true; basis: CryptoSpotPriceBasis }>
  | Readonly<{ ok: false; reason: PriceBasisReadFailureReason }> {
  if (input.instrument !== 'btc' && input.instrument !== 'eth' && input.instrument !== 'sol') {
    return { ok: false, reason: 'instrument-unsupported' }
  }
  if (input.priceBasis === undefined) return { ok: true, basis: defaultSpotBasis(input.instrument) }
  const basis = input.priceBasis
  if (basis === null || typeof basis !== 'object') return { ok: false, reason: 'price-basis-unsupported' }
  if (basis.market !== 'crypto-spot') return { ok: false, reason: 'price-basis-unsupported' }
  const issue = cryptoSpotBasisFailure(basis)
  if (issue !== undefined) return { ok: false, reason: issue }
  if (basis.instrument !== input.instrument) return { ok: false, reason: 'instrument-unsupported' }
  return { ok: true, basis }
}

function seriesFailure(
  instrument: PriceBasisInstrument,
  range: PriceBasisRange,
  asOf: string,
  reason: PriceBasisReadFailureReason
): PriceSeriesReading {
  return Object.freeze({ ok: false, instrument, range, asOf, reason })
}

async function safeReadSeries(
  reader: Pick<CryptoSpotSeriesReader, 'readSeries'>, input: CryptoSpotSeriesInput
): Promise<CryptoSpotSeriesResult> {
  try {
    return await reader.readSeries(input)
  } catch {
    return Object.freeze({ ok: false as const, reason: 'provider-unavailable' })
  }
}

function missingSigmaFor(asOfMs: number, reason: PriceBasisReadFailureReason): UtcDayCloseSigmaReading {
  if (Number.isFinite(asOfMs)) return missingUtcDayCloseSigma(asOfMs, reason)
  return Object.freeze({
    value: null, sampleCount: 0, method: PRICE_BASIS_SIGMA_POLICY.method,
    fromDay: '', toDay: '', resolution: null, missingReason: reason
  })
}

/** 24h（5m 点）或 7d（1h 点）的现货价格序列 + 窗口内已发生高低（含锚点与高低点时点）。 */
export async function readPriceSeries(input: PriceBasisSeriesInput): Promise<PriceSeriesReading> {
  const validated = spotBasisOf(input)
  if (!validated.ok) return seriesFailure(input.instrument, input.range, input.asOf, validated.reason)
  if (input.range !== '24h' && input.range !== '7d') {
    return seriesFailure(input.instrument, input.range, input.asOf, 'instrument-unsupported')
  }
  const asOfMs = Date.parse(input.asOf)
  if (!Number.isFinite(asOfMs)) {
    return seriesFailure(input.instrument, input.range, input.asOf, 'instrument-unsupported')
  }
  const reader = configuredReader
  if (reader === undefined) return seriesFailure(input.instrument, input.range, input.asOf, 'not-wired')
  const window = priceSeriesWindow(input.range, asOfMs)
  const interval = input.range === '24h' ? '5m' : '1h'
  const outcome = await safeReadSeries(reader, {
    basis: validated.basis,
    interval,
    fromMs: window.windowStartMs - window.intervalMs,
    toMs: window.analysisEndMs
  })
  if (!outcome.ok) return seriesFailure(input.instrument, input.range, input.asOf, outcome.reason)
  if (outcome.bars.length === 0) {
    return seriesFailure(input.instrument, input.range, input.asOf, 'no-bar-at-or-before')
  }
  return buildPriceSeriesReading({
    instrument: input.instrument,
    priceBasis: validated.basis,
    range: input.range,
    asOf: input.asOf,
    asOfMs,
    bars: outcome.bars
  })
}

/** σ：20 个 UTC 自然日简单日收益的样本标准差（n−1，21 根 UTC 日收盘）；不足给缺失 + 原因。 */
export async function readSigma20d(input: PriceBasisReadInput): Promise<UtcDayCloseSigmaReading> {
  const asOfMs = Date.parse(input.asOf)
  const validated = spotBasisOf(input)
  if (!validated.ok) return missingSigmaFor(asOfMs, validated.reason)
  if (!Number.isFinite(asOfMs)) return missingSigmaFor(asOfMs, 'instrument-unsupported')
  const reader = configuredReader
  if (reader === undefined) return missingSigmaFor(asOfMs, 'not-wired')
  const window = utcDayCloseSigmaWindow(asOfMs)
  const outcome = await safeReadSeries(reader, {
    basis: validated.basis,
    interval: '1h',
    fromMs: window.fromDayStartMs,
    toMs: window.toDayEndMs
  })
  if (!outcome.ok) return missingSigmaFor(asOfMs, outcome.reason)
  return sigma20dFromHourlyBars({ instrument: input.instrument, bars: outcome.bars, asOfMs })
}

/**
 * 酉鸡快照一次取齐（一次 1h + 一次 5m 外呼）：24h/7d 序列与高低、σ、窗口成交量合计。
 * 某一路读不到只缺那一路（带原因），不把整份打回；基读不了整份 `ok: false`。
 */
export async function readPriceBasisSnapshot(input: PriceBasisReadInput): Promise<PriceBasisSnapshotReading> {
  const asOfMs = Date.parse(input.asOf)
  const validated = spotBasisOf(input)
  if (!validated.ok) return Object.freeze({ ok: false, instrument: input.instrument, reason: validated.reason })
  if (!Number.isFinite(asOfMs)) return Object.freeze({ ok: false, instrument: input.instrument, reason: 'instrument-unsupported' })
  const reader = configuredReader
  if (reader === undefined) return Object.freeze({ ok: false, instrument: input.instrument, reason: 'not-wired' })
  const basis = validated.basis
  const sigmaWindow = utcDayCloseSigmaWindow(asOfMs)
  const hourly = await safeReadSeries(reader, {
    basis, interval: '1h', fromMs: sigmaWindow.fromDayStartMs, toMs: asOfMs
  })
  const sevenDay = hourly.ok && hourly.bars.length > 0
    ? buildPriceSeriesReading({
      instrument: input.instrument, priceBasis: basis, range: '7d', asOf: input.asOf, asOfMs, bars: hourly.bars
    })
    : seriesFailure(input.instrument, '7d', input.asOf, hourly.ok ? 'no-bar-at-or-before' : hourly.reason)
  const sigma20d = hourly.ok
    ? sigma20dFromHourlyBars({ instrument: input.instrument, bars: hourly.bars, asOfMs })
    : missingSigmaFor(asOfMs, hourly.reason)
  const window24 = priceSeriesWindow('24h', asOfMs)
  const fiveMinute = await safeReadSeries(reader, {
    basis, interval: '5m', fromMs: window24.windowStartMs - window24.intervalMs, toMs: window24.analysisEndMs
  })
  const day = fiveMinute.ok && fiveMinute.bars.length > 0
    ? buildPriceSeriesReading({
      instrument: input.instrument, priceBasis: basis, range: '24h', asOf: input.asOf, asOfMs, bars: fiveMinute.bars
    })
    : seriesFailure(input.instrument, '24h', input.asOf, fiveMinute.ok ? 'no-bar-at-or-before' : fiveMinute.reason)
  const volume: Record<PriceBasisRange, PriceBasisVolumeSummary | null> = {
    '24h': volumeSummaryOf(day),
    '7d': volumeSummaryOf(sevenDay)
  }
  return Object.freeze({
    ok: true,
    instrument: input.instrument,
    priceBasis: basis,
    asOf: input.asOf,
    series: Object.freeze({ '24h': day, '7d': sevenDay }),
    sigma20d,
    volume: Object.freeze(volume)
  })
}
