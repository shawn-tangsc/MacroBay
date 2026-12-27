import { COINGECKO_GLOBAL_SOURCE_ID } from '../contracts/coingeckoGlobalSeriesContracts'
import { marketWatchCoingeckoGlobalSeriesStore } from '../public-query/marketWatchRuntimeAccess'
import { parseCoingeckoGlobalPayload } from '../sources/coingeckoMarketParser'
import type { CoingeckoGlobalObservation, CoingeckoGlobalSeriesStore } from './coingeckoGlobalSeriesStore'

/**
 * `onMetricWindow` 唯一口里给 `coingecko-market` 的那一行分发：把采集原文里这次全球读数
 * 写进能力自有的 10 分钟序列库（`coingecko-global-series.sqlite`），供行情带两格冻结 24h 走势。
 *
 * 口径照 `parseCoingeckoGlobalPayload`（同一个 parser，不另抄一份字段解析）；缺字段写 NULL 不写 0。
 * 与其它窗口 sink 同姿态：**从不抛**——采集的 item、健康与通知是正事，这里是第二份副本；
 * 写失败记日志并按 `skipped` 返回，不静默。
 */
export type CoingeckoGlobalSeriesSinkInput = Readonly<{
  sourceId: string
  payloadBody?: string
  payloadMetaJson?: string
}>

export type CoingeckoGlobalSeriesSinkWrite = Readonly<{
  state: 'stored' | 'unchanged' | 'expired' | 'invalid-input' | 'skipped' | 'unrecognized'
  added: number
  pruned: number
}>

const skipped = (excluded?: 'skipped' | 'unrecognized'): CoingeckoGlobalSeriesSinkWrite =>
  Object.freeze({ state: excluded ?? 'skipped' as const, added: 0, pruned: 0 })

function positiveOrNull(value: number | null): number | null {
  return value !== null && value > 0 ? value : null
}

function dominanceOrNull(value: number | null): number | null {
  return value !== null && value > 0 && value <= 100 ? value : null
}

/** 从采集原文解析这一次观测；不可解析 / 缺 `updated_at` / 一个可用读数都没有 → undefined。 */
export function coingeckoGlobalObservationOf(payloadBody: string): CoingeckoGlobalObservation | undefined {
  let drafts: ReturnType<typeof parseCoingeckoGlobalPayload>
  try {
    drafts = parseCoingeckoGlobalPayload(JSON.parse(payloadBody), { sourceId: COINGECKO_GLOBAL_SOURCE_ID })
  } catch {
    return undefined
  }
  const first = drafts[0]
  if (first === undefined) return undefined
  const observedAtMs = Date.parse(first.releaseTime)
  if (!Number.isFinite(observedAtMs) || observedAtMs < 0) return undefined
  const valueOf = (metricKey: string): number | null => {
    const draft = drafts.find(entry => entry.metricKey === metricKey)
    return draft !== undefined && Number.isFinite(draft.actual) ? draft.actual : null
  }
  return Object.freeze({
    observedAtMs,
    totalMarketCapUsd: positiveOrNull(valueOf('CRYPTO_TOTAL_MARKET_CAP')),
    btcDominancePct: dominanceOrNull(valueOf('CRYPTO_BTC_DOMINANCE')),
    marketCapChange24hPct: valueOf('CRYPTO_MARKET_CAP_CHANGE_24H')
  })
}

export function createCoingeckoGlobalSeriesSink(deps: Readonly<{
  store?: Pick<CoingeckoGlobalSeriesStore, 'record'>
  /** 晚绑定取 store（生产装配由 `configureMarketWatchRuntime` 建好）；不传用运行期访问口。 */
  storeOf?: () => Pick<CoingeckoGlobalSeriesStore, 'record'> | undefined
  now?: () => number
  log?: (event: string, fields: Readonly<Record<string, unknown>>) => void
}> = {}) {
  const log = deps.log ?? ((event: string, fields: Readonly<Record<string, unknown>>) => {
    console.log(JSON.stringify({ marker: 'MI_COINGECKO_GLOBAL_SERIES', event, ...fields }))
  })
  const resolveStore = (): Pick<CoingeckoGlobalSeriesStore, 'record'> | undefined =>
    deps.store ?? deps.storeOf?.() ?? marketWatchCoingeckoGlobalSeriesStore()

  return (input: CoingeckoGlobalSeriesSinkInput): CoingeckoGlobalSeriesSinkWrite => {
    if (input.sourceId !== COINGECKO_GLOBAL_SOURCE_ID) return skipped()
    if (typeof input.payloadBody !== 'string' || input.payloadBody.trim() === '') return skipped()
    const observation = coingeckoGlobalObservationOf(input.payloadBody)
    if (observation === undefined) {
      log('payload-unrecognized', { sourceId: input.sourceId })
      return skipped('unrecognized')
    }
    if (observation.totalMarketCapUsd === null && observation.btcDominancePct === null &&
      observation.marketCapChange24hPct === null) return skipped()
    const store = resolveStore()
    if (store === undefined) {
      log('store-unavailable', { sourceId: input.sourceId })
      return skipped()
    }
    try {
      const result = store.record({ ...observation, fetchedAtMs: (deps.now ?? Date.now)() })
      if (result.state === 'invalid-input') log('invalid-input', { sourceId: input.sourceId })
      return result
    } catch (error) {
      log('write-failed', {
        sourceId: input.sourceId,
        reason: error instanceof Error ? error.message : String(error)
      })
      return skipped()
    }
  }
}

/**
 * 生产 `onMetricWindow` 唯一口里加的一行：`marketWatchMetricWindowSink(input)`。
 * store 晚绑定（`configureMarketWatchRuntime` 建好的那一份）；未配置时记日志并跳过，不抛。
 */
export const marketWatchMetricWindowSink = createCoingeckoGlobalSeriesSink()
