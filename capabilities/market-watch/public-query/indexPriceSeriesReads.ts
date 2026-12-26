import type { ClosedBar, StoredSymbol } from '../cross-asset/binanceCrossAssetClient'
import { crossAssetPolicy } from '../cross-asset/crossAssetPolicy'
import { selectCrossAssetIndexSource } from '../cross-asset/crossAssetIndexSource'
import { buildIndexPriceSeriesReading, indexPriceSeriesWindow } from '../cross-asset/indexPriceSeries'
import type {
  IndexPriceSeriesFailureReason, IndexPriceSeriesInput, IndexPriceSeriesReading
} from '../contracts/indexPriceSeriesContracts'
import { marketWatchCrossAssetStore } from './marketWatchRuntimeAccess'

const INDEX_SOURCE_META = Object.freeze({
  proxy: Object.freeze({
    indexSource: 'proxy' as const, proxy: true,
    symbol: 'QQQUSDT' as const, sourceId: 'binance-futures-positioning' as const
  }),
  real: Object.freeze({
    indexSource: 'real' as const, proxy: false,
    symbol: 'USTEC' as const, sourceId: 'realmarketapi-market' as const
  })
})

function failure(
  input: IndexPriceSeriesInput,
  reason: IndexPriceSeriesFailureReason
): IndexPriceSeriesReading {
  return Object.freeze({
    ok: false as const,
    instrument: 'index' as const,
    range: input.range,
    asOf: input.asOf,
    reason
  })
}

/**
 * 读跨资产 store 的一段已收盘 bar。store 有单次读取上限（`historyMaxPoints × 5m`），
 * 7 天窗口正好够到上限，所以按上限切成互不重叠的几片再合并；跨度不合法时 store 会抛，交给调用方归因。
 */
function readStoredBars(
  store: NonNullable<ReturnType<typeof marketWatchCrossAssetStore>>,
  symbol: StoredSymbol,
  fromMs: number,
  toMs: number,
  asOfMs: number
): ClosedBar[] {
  const capMs = crossAssetPolicy.historyMaxPoints * crossAssetPolicy.intervalMs
  const span = toMs - fromMs
  if (!Number.isSafeInteger(fromMs) || !Number.isSafeInteger(toMs) || span <= 0) return []
  const pieces = Math.max(1, Math.ceil(span / (capMs - 1)))
  const bars: ClosedBar[] = []
  let cursor = fromMs
  for (let index = 0; index < pieces && cursor <= toMs; index += 1) {
    const end = index === pieces - 1 ? toMs : fromMs + Math.floor(((index + 1) * span) / pieces)
    bars.push(...store.queryAt({ symbol, fromMs: cursor, toMs: end, asOfMs }))
    cursor = end + 1
  }
  return bars
}

/**
 * 纳指（NDX / QQQ）价格级序列读口（酉鸡跨资产走势，2026-12-26）。
 *
 * **只读已采集的跨资产 store**（`QQQUSDT` 代币化代理 / `USTEC` 真指数），不新源、不新采集、不补点。
 * 行选择照跨资产快照的**历史**口径（`asOf` 固定）：有代理已落库 bar 就用代理并标 `proxy: true`，
 * 否则用真指数；两腿窗口内都没有 bar → `index-level-series-unavailable`。
 * 读不到 ≠ 没有：未接线 `not-wired`、存储异常 `storage-unavailable`、参数不合法 `instrument-unsupported`。
 */
export function readIndexPriceSeries(input: IndexPriceSeriesInput): IndexPriceSeriesReading {
  if (input.range !== '24h' && input.range !== '7d') return failure(input, 'instrument-unsupported')
  const asOfMs = Date.parse(input.asOf)
  if (!Number.isFinite(asOfMs)) return failure(input, 'instrument-unsupported')
  const store = marketWatchCrossAssetStore()
  if (store === undefined) return failure(input, 'not-wired')
  const window = indexPriceSeriesWindow(input.range, asOfMs)
  const fromMs = window.windowStartMs - crossAssetPolicy.intervalMs
  const toMs = window.analysisEndMs
  let proxyBars: ClosedBar[]
  let realBars: ClosedBar[]
  try {
    proxyBars = readStoredBars(store, crossAssetPolicy.index.proxySymbol as StoredSymbol, fromMs, toMs, asOfMs)
    realBars = readStoredBars(store, crossAssetPolicy.index.symbol as StoredSymbol, fromMs, toMs, asOfMs)
  } catch {
    return failure(input, 'storage-unavailable')
  }
  const presentInWindow = (bars: readonly ClosedBar[]): boolean =>
    bars.some(bar => bar.barEndMs >= window.windowStartMs && bar.barEndMs <= window.analysisEndMs)
  // 历史口径：读者此刻有没有开实时流不改变「库里那段时间是谁的收盘」。代理可答的前提是它确有 bar。
  const indexSource = selectCrossAssetIndexSource({
    proxyAvailable: presentInWindow(proxyBars),
    liveState: 'live',
    realAvailable: presentInWindow(realBars),
    feedState: 'pending'
  })
  if (indexSource === 'unavailable') return failure(input, 'index-level-series-unavailable')
  const reading = buildIndexPriceSeriesReading({
    range: input.range,
    asOf: input.asOf,
    asOfMs,
    bars: indexSource === 'proxy' ? proxyBars : realBars,
    ...INDEX_SOURCE_META[indexSource]
  })
  if (reading.points.length === 0) return failure(input, 'no-bar-at-or-before')
  return reading
}
