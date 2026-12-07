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

function mapUrl(): string {
  const query = new URLSearchParams({ coin: 'BTC', range: liquidationMapReferencePolicy.range })
  return `${BASE_URL}${liquidationMapReferencePolicy.endpointPath}?${query.toString()}`
}

export function createFuturesCrowdingRead(deps: Readonly<{
  request: FuturesCrowdingRequest
  getApiKey: () => Promise<string>
}>) {
  /** 读一条端点：网络失败与信封坏掉都归到调用方那一侧的「读不到」。 */
  async function readJson(url: string): Promise<unknown | undefined> {
    let apiKey: string
    try {
      apiKey = await deps.getApiKey()
    } catch {
      return undefined
    }
    try {
      const result = await deps.request({ url, apiKey })
      if (!result.ok) return undefined
      return JSON.parse(result.body) as unknown
    } catch {
      // 传输层抛出来也算读不到：这一层不把异常放进采集路径，调用方只看三态。
      return undefined
    }
  }

  return {
    /** 三条多空比：一条读不到就整份读不到，不拿另两条顶。 */
    async ratios(input: Readonly<{ asOf: string; asset: 'btc' | 'eth' }>): Promise<LongShortRatioResult> {
      const window = futuresCrowdingWindow(input.asOf)
      if (window === undefined) return { state: 'unavailable', failureCode: longShortRatioPolicy.unavailableFailureCode }
      const payloads: Record<string, unknown> = {}
      for (const [series, path] of Object.entries(RATIO_PATHS)) {
        const payload = await readJson(ratioUrl(path, input.asset, window))
        if (payload === undefined) return { state: 'unavailable', failureCode: longShortRatioPolicy.unavailableFailureCode }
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
      const btc = parseFootprintAsset(await readJson(footprintUrl('btc', window)), 'btc')
      const eth = parseFootprintAsset(await readJson(footprintUrl('eth', window)), 'eth')
      return composeFootprintDensity({ asOf: input.asOf, btc, eth })
    },
    /** 清算地图参考层：固定 7 天、只取 Binance 那一项。 */
    async liquidationMap(input: Readonly<{ asOf: string; asset: 'btc' | 'eth' }>): Promise<LiquidationMapReferenceResult> {
      const payload = await readJson(mapUrl())
      if (payload === undefined) {
        return { state: 'unavailable', failureCode: liquidationMapReferencePolicy.unavailableFailureCode }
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
