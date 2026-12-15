import { longShortRatioPolicy, type LongShortRatioResult } from '../../../contracts/longShortRatio'
import { liquidationMapReferencePolicy, type LiquidationMapReferenceResult } from '../../../contracts/liquidationMapReference'
import { footprintDensityPolicy, type FootprintAsset, type FootprintDensityResult } from '../../../contracts/footprintDensity'
import { parseLongShortRatio } from './longShortRatioParsing'
import { composeFootprintDensity, parseFootprintAsset } from './footprintDensityParsing'
import { parseLiquidationMapReference } from './liquidationMapParsing'

/**
 * 0xRouter 合约拥挤度两条小端点的采集（多空比三条 + 清算地图参考层）。
 *
 * 三件由实测（2026-12-07）逼出来的写法：
 *
 * - **窗口靠 `endTime` 倒推**：源上 `startTime` 不生效（固定回 500 条），所以真正的边界只能自己算；
 *   同时它仍会校验「跨度 / interval ≤ 300 根」，超了直接 400 —— 所以窗口取 7 天 + 1 小时根，
 *   正好 168 根，既在它的校验内、也够契约用。
 * - **单所**：多空比的 `cexname` 只接受单个交易所；清算地图取 `aggregated-map` 里
 *   `CexName === 'Binance'` 那一项。源的「聚合」值不可信（实测多所入参与单所逐字相同）。
 * - **两条端点各三个请求**：多空比三条序列是三个端点（全市场账户 / 大户账户 / 大户持仓），
 *   加起来 4 次；15 分钟一轮的预算（10 次/分）够，但不并发放大。
 *
 * 传输与密钥注入进来：这一层不碰网络细节，也就能在用例里用真形状的响应跑通。
 */
export type FuturesCrowdingRequest = (input: Readonly<{ url: string; apiKey: string }>) =>
  Promise<Readonly<{ ok: true; body: string } | { ok: false; reason: string }>>

const HOUR_MS = 60 * 60 * 1_000

/** 多空比三条端点：一条序列一个端点，键与契约的 `series` 同名。 */
const RATIO_PATHS = Object.freeze({
  topPositions: '/cexdata/futures/funding-rate/top-long-short-position-ratio/history',
  topAccounts: '/cexdata/futures/funding-rate/top-long-short-account-ratio/history',
  allAccounts: '/cexdata/futures/funding-rate/global-long-short-account-ratio/history'
} satisfies Record<string, string>)

const BASE_URL = 'https://0xrouter.app'
/** 只取 Binance：多空比的 `cexname` 与清算地图挑出的那一项都按它。 */
const CEX = 'Binance'
const PAIR_BY_ASSET = Object.freeze({ btc: 'BTCUSDT', eth: 'ETHUSDT' })

/** 7 天窗口的请求边界：末点对齐整小时，起点往前推 168 根。 */
export function futuresCrowdingWindow(asOf: string): Readonly<{ startTime: number; endTime: number }> | undefined {
  const end = Date.parse(asOf)
  if (!Number.isFinite(end)) return undefined
  const endTime = Math.floor(end / HOUR_MS) * HOUR_MS
  return Object.freeze({ startTime: Math.floor((endTime - longShortRatioPolicy.windowMs) / 1_000), endTime: Math.floor(endTime / 1_000) })
}

function ratioUrl(path: string, asset: 'btc' | 'eth', window: Readonly<{ startTime: number; endTime: number }>): string {
  const query = new URLSearchParams({
    cexname: CEX,
    pair: PAIR_BY_ASSET[asset],
    interval: '1h',
    startTime: String(window.startTime),
    endTime: String(window.endTime)
  })
  return `${BASE_URL}${path}?${query.toString()}`
}

function footprintUrl(asset: FootprintAsset, window: Readonly<{ startTime: number; endTime: number }>): string {
  const query = new URLSearchParams({
    cexname: CEX,
    pair: PAIR_BY_ASSET[asset],
    interval: '1h',
    startTime: String(window.startTime),
    endTime: String(window.endTime)
  })
  return `${BASE_URL}${footprintDensityPolicy.endpointPath}?${query.toString()}`
}

/** 币种按资产走：写死 BTC 会让 ETH 那次拿到 BTC 的地图（真机 bug，成功也是错的）。 */
function mapUrl(asset: 'btc' | 'eth'): string {
  const query = new URLSearchParams({ coin: asset.toUpperCase(), range: liquidationMapReferencePolicy.range })
  return `${BASE_URL}${liquidationMapReferencePolicy.endpointPath}?${query.toString()}`
}

/**
 * 失败原因的闭集。没有它，「这次没读到」就只能干瞪眼——真机那次清算层读不到，三种可能
 * （限流、网络、解析）在日志里长得一模一样。
 */
export type FuturesCrowdingFailureReasonCode =
  | 'http-429' | 'http-4xx' | 'http-5xx' | 'network' | 'parse' | 'missing-key'

/** 端点名进日志用：一眼看出是哪一条失败了。 */
export type FuturesCrowdingEndpoint = 'ratio' | 'footprint' | 'liquidation-map'

export function classifyFuturesCrowdingFailure(reason: string): Readonly<{
  reasonCode: FuturesCrowdingFailureReasonCode
  detail?: string
}> {
  if (reason === 'credential-not-configured') return { reasonCode: 'missing-key' }
  if (reason === 'http-429') return { reasonCode: 'http-429' }
  const http = /^http-(\d{3})$/.exec(reason)
  if (http !== null) {
    const status = Number(http[1])
    if (status === 429) return { reasonCode: 'http-429' }
    if (status >= 500) return { reasonCode: 'http-5xx' }
    if (status >= 400) return { reasonCode: 'http-4xx', detail: reason }
    return { reasonCode: 'network', detail: reason }
  }
  // 传输层的其余拒绝（fetch 不可用、请求抛错、响应过大）都算网络这一档，原文进 detail 备查。
  return { reasonCode: 'network', detail: reason }
}

export function createFuturesCrowdingRead(deps: Readonly<{
  request: FuturesCrowdingRequest
  getApiKey: () => Promise<string>
  /** 结构化日志出口（测试里注入收集器）；默认打一行 JSON。日志里只有端点与原因码，没有 token。 */
  log?: (entry: Readonly<{ marker: string; endpoint: FuturesCrowdingEndpoint; reasonCode: FuturesCrowdingFailureReasonCode; detail?: string }>) => void
}>) {
  const log = deps.log ?? ((entry: { marker: string }): void => console.log(JSON.stringify(entry)))
  /** 最近一次读失败的原因码：429 要单独报给界面（被限流 vs 真读不到）。 */
  let lastFailure: FuturesCrowdingFailureReasonCode | undefined
  /** 失败只在**一处**记：端点 + 原因码，不含 URL、不含凭据。 */
  function logFailure(endpoint: FuturesCrowdingEndpoint, reasonCode: FuturesCrowdingFailureReasonCode, detail?: string): void {
    log({
      marker: 'MI_FUTURES_CROWDING_READ_FAILED', endpoint, reasonCode, ...(detail === undefined ? {} : { detail })
    })
  }

  /** 读一条端点：网络失败与信封坏掉都归到调用方那一侧的「读不到」，但**原因留在日志里**。 */
  /**
   * 这一轮是否被限流。读失败分两种：普通失败与 http-429——后者要让界面说「被限流，稍后自动重试」，
   * 不能与「没数据」混成一句（2026-12-07 真机）。
   */
  async function readJson(endpoint: FuturesCrowdingEndpoint, url: string): Promise<unknown | undefined> {
    let apiKey: string
    try {
      apiKey = await deps.getApiKey()
    } catch {
      logFailure(endpoint, 'missing-key')
      lastFailure = 'missing-key'
      return undefined
    }
    let body: string
    try {
      const result = await deps.request({ url, apiKey })
      if (!result.ok) {
        const classified = classifyFuturesCrowdingFailure(result.reason)
        logFailure(endpoint, classified.reasonCode, classified.detail)
        lastFailure = classified.reasonCode
        return undefined
      }
      body = result.body
    } catch {
      // 传输层抛出来也算读不到：这一层不把异常放进采集路径，调用方只看三态。
      logFailure(endpoint, 'network')
      lastFailure = 'network'
      return undefined
    }
    try {
      return JSON.parse(body) as unknown
    } catch {
      // 信封坏掉与网络失败要分开记：一个该等，一个该改解析。
      logFailure(endpoint, 'parse')
      lastFailure = 'parse'
      return undefined
    }
  }

  /** 429 单独成码：界面据此说「被限流，稍后自动重试」并直接进冷却。 */
  const ratioFailureCode = (): typeof longShortRatioPolicy.unavailableFailureCode | typeof longShortRatioPolicy.rateLimitedFailureCode =>
    lastFailure === 'http-429' ? longShortRatioPolicy.rateLimitedFailureCode : longShortRatioPolicy.unavailableFailureCode

  return {
    /** 三条多空比：一条读不到就整份读不到，不拿另两条顶。 */
    async ratios(input: Readonly<{ asOf: string; asset: 'btc' | 'eth' }>): Promise<LongShortRatioResult> {
      const window = futuresCrowdingWindow(input.asOf)
      if (window === undefined) return { state: 'unavailable', failureCode: longShortRatioPolicy.unavailableFailureCode }
      const payloads: Record<string, unknown> = {}
      for (const [series, path] of Object.entries(RATIO_PATHS)) {
        const payload = await readJson('ratio', ratioUrl(path, input.asset, window))
        if (payload === undefined) return { state: 'unavailable', failureCode: ratioFailureCode() }
        payloads[series] = payload
      }
      return parseLongShortRatio({
        payloads: payloads as never,
        asset: input.asset,
        asOf: input.asOf
      })
    },
    /**
     * 足迹图：**两次请求**（端点按交易对取，一次一个资产），合成一份两资产的 DTO。
     * 任一路读不到就整份读不到——拿一个资产顶两个，读者会以为另一个资产没有成交。
     */
    async footprint(input: Readonly<{ asOf: string; asset: FootprintAsset }>): Promise<FootprintDensityResult> {
      const window = futuresCrowdingWindow(input.asOf)
      if (window === undefined) {
        return { state: 'unavailable', failureCode: footprintDensityPolicy.unavailableFailureCode }
      }
      const btc = parseFootprintAsset(await readJson('footprint', footprintUrl('btc', window)), 'btc')
      const eth = parseFootprintAsset(await readJson('footprint', footprintUrl('eth', window)), 'eth')
      const composed = composeFootprintDensity({ asOf: input.asOf, btc, eth })
      return composed.state === 'unavailable' && lastFailure === 'http-429'
        ? { state: 'unavailable', failureCode: footprintDensityPolicy.rateLimitedFailureCode }
        : composed
    },
    /** 清算地图参考层：固定 7 天、只取 Binance 那一项。 */
    async liquidationMap(input: Readonly<{ asOf: string; asset: 'btc' | 'eth' }>): Promise<LiquidationMapReferenceResult> {
      const payload = await readJson('liquidation-map', mapUrl(input.asset))
      if (payload === undefined) {
        return {
          state: 'unavailable',
          failureCode: lastFailure === 'http-429'
            ? liquidationMapReferencePolicy.rateLimitedFailureCode
            : liquidationMapReferencePolicy.unavailableFailureCode
        }
      }
      return parseLiquidationMapReference({ payload, asset: input.asset, asOf: input.asOf })
    }
  }
}

/** 供上层做「三条端点的预算够不够」的判断：一轮要几次请求。 */
export const futuresCrowdingRequestCount = Object.freeze({
  ratios: Object.keys(RATIO_PATHS).length,
  liquidationMap: 1
})
