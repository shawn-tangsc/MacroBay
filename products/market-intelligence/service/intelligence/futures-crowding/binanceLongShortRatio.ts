import { longShortRatioPolicy, type LongShortRatioResult } from '../../../contracts/longShortRatio'

/**
 * 多空比直连币安（2026-12-07 用户定：默认币安，0xRouter 只留给足迹图与清算地图）。
 *
 * 三条都是公开接口、无需密钥：
 * `fapi.binance.com/futures/data/{globalLongShortAccountRatio,topLongShortAccountRatio,topLongShortPositionRatio}`
 * 参数 `symbol=BTCUSDT|ETHUSDT&period=1h&limit=168`。
 *
 * **口径实测（2026-12-07 同一批数据，BTC）**：两边数值逐位相同，唯一差别是**时间戳标签差一小时**——
 * 币安 21:00Z 的 2.1516 对应 0xRouter 20:00Z 的 2.1516。所以换源不会换出一套数；
 * 大户持仓比在第 3–4 位小数上偶有 0.0003 的差（源侧对 longAccount 的四舍五入），不影响判读。
 */
export const binanceRatioPolicy = Object.freeze({
  baseUrl: 'https://fapi.binance.com',
  paths: Object.freeze({
    topPositions: '/futures/data/topLongShortPositionRatio',
    topAccounts: '/futures/data/topLongShortAccountRatio',
    allAccounts: '/futures/data/globalLongShortAccountRatio'
  }),
  period: '1h',
  /** 与契约窗口同一份：7 天 × 24 根。 */
  limit: 168,
  pairByAsset: Object.freeze({ btc: 'BTCUSDT', eth: 'ETHUSDT' }),
  unavailableFailureCode: 'long-short-ratio-query-unavailable' as const
})

export type BinanceRatioRequest = (input: Readonly<{ url: string }>) =>
  Promise<Readonly<{ ok: true; body: string } | { ok: false; reason: string }>>

type BinanceRow = Readonly<{ symbol: string; longShortRatio: string; timestamp: number }>

function url(path: string, asset: 'btc' | 'eth'): string {
  const query = new URLSearchParams({
    symbol: binanceRatioPolicy.pairByAsset[asset],
    period: binanceRatioPolicy.period,
    limit: String(binanceRatioPolicy.limit)
  })
  return `${binanceRatioPolicy.baseUrl}${path}?${query.toString()}`
}

/** 一行必须是 `{symbol, longShortRatio, timestamp}` 且比值可解析；别的形状一律判读不到。 */
function readRows(payload: unknown, asset: 'btc' | 'eth'): readonly BinanceRow[] | undefined {
  if (!Array.isArray(payload) || payload.length === 0) return undefined
  const rows: BinanceRow[] = []
  for (const entry of payload) {
    if (entry === null || typeof entry !== 'object') return undefined
    const row = entry as Record<string, unknown>
    if (typeof row.symbol !== 'string' || row.symbol !== binanceRatioPolicy.pairByAsset[asset]) return undefined
    if (typeof row.timestamp !== 'number' || !Number.isFinite(row.timestamp)) return undefined
    const ratio = typeof row.longShortRatio === 'string' ? Number(row.longShortRatio) : row.longShortRatio
    if (typeof ratio !== 'number' || !Number.isFinite(ratio) || ratio <= 0) return undefined
    rows.push({ symbol: row.symbol, longShortRatio: String(ratio), timestamp: row.timestamp })
  }
  return Object.freeze(rows.sort((left, right) => left.timestamp - right.timestamp))
}

export function createBinanceLongShortRatioRead(deps: Readonly<{ request: BinanceRatioRequest }>) {
  return {
    /** 三条序列一次读完；任一条读不到就整份读不到（与 0xRouter 那边同一条纪律）。 */
    async ratios(input: Readonly<{ asOf: string; asset: 'btc' | 'eth' }>): Promise<LongShortRatioResult> {
      const series: Record<string, readonly BinanceRow[]> = {}
      for (const [id, path] of Object.entries(binanceRatioPolicy.paths)) {
        let payload: unknown
        try {
          const result = await deps.request({ url: url(path, input.asset) })
          if (!result.ok) return { state: 'unavailable', failureCode: binanceRatioPolicy.unavailableFailureCode }
          payload = JSON.parse(result.body) as unknown
        } catch {
          return { state: 'unavailable', failureCode: binanceRatioPolicy.unavailableFailureCode }
        }
        const rows = readRows(payload, input.asset)
        if (rows === undefined) return { state: 'unavailable', failureCode: binanceRatioPolicy.unavailableFailureCode }
        series[id] = rows
      }
      const points = (id: keyof typeof binanceRatioPolicy.paths) =>
        series[id]!.map((row) => ({ observedAt: new Date(row.timestamp).toISOString(), ratio: Number(row.longShortRatio) }))
      return {
        state: 'available',
        asOf: input.asOf,
        asset: input.asset,
        barMs: longShortRatioPolicy.barMs,
        windowMs: longShortRatioPolicy.windowMs,
        points: {
          topPositions: points('topPositions'),
          topAccounts: points('topAccounts'),
          allAccounts: points('allAccounts')
        }
      }
    }
  }
}
