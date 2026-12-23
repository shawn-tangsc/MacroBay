import {
  parseBasisSnapshot,
  parseFundingArbitrage,
  parseLiquidationBuckets,
  parseLiquidationOrders,
  parseMaxPain,
  parseNetPositionV2,
  parsePremiumIndexSnapshot,
  parseWhalePositions,
  type ArbitrageRow,
  type BasisSnapshot,
  type LiquidationBucketPoint,
  type LiquidationOrder,
  type MaxPainSnapshot,
  type NetPositionPoint,
  type PremiumIndexSnapshot,
  type WhalePosition
} from './cockpitReadings'

/**
 * 驾驶舱九段的取数（2026-12-08）。
 *
 * 三条纪律，每条都对着一次真机教训：
 * - **路径与参数按线上写，不按文档猜**：`hyperliquid` 那一族少了 `/futures` 就是 400
 *   `Endpoint group 'hyperliquid' is not allowed`；`liquidation/order` 的 `volUsd` 是必填。
 * - **一份响应服务两个币**（鲸鱼、跨所费率、最大痛点）：这几个端点一次就回全币种，按币过滤在本地做，
 *   免得一次打开两只卡就打两次额度。
 * - **失败不编数**：任何一条读不到都回 `undefined`，由读口翻成 `unavailable` 并带原因码；
 *   这里不返回「空数组」冒充「确实没有」。
 *
 * 这一层不碰数据库、不碰 React：传输函数注入进来，用例里用真形状的响应跑通。
 */
export const cockpitRemotePolicy = Object.freeze({
  baseUrl: 'https://0xrouter.app',
  /** 0xRouter 的 `cexname` 只接受单个交易所；与合约拥挤度那三条同一所。 */
  cex: 'Binance',
  pairByAsset: Object.freeze({ btc: 'BTCUSDT', eth: 'ETHUSDT' }),
  coinByAsset: Object.freeze({ btc: 'BTC', eth: 'ETH' }),
  paths: Object.freeze({
    netPosition: '/cexdata/futures/v2/net-position/history',
    liquidationBuckets: '/cexdata/futures/liquidation/aggregated-history',
    liquidationOrders: '/cexdata/futures/liquidation/order',
    maxPain: '/cexdata/futures/liquidation/max-pain',
    whalePosition: '/cexdata/futures/hyperliquid/whale-position',
    arbitrage: '/cexdata/futures/funding-rate/arbitrage'
  }),
  /** 币安直连：基差与当期费率都是公开接口，不占 0xRouter 额度。 */
  binance: Object.freeze({
    basis: 'https://fapi.binance.com/futures/data/basis',
    premiumIndex: 'https://fapi.binance.com/fapi/v1/premiumIndex'
  }),
  /** 整点桶窗口：24 小时 = 24 根 1h。 */
  windowMs: 24 * 60 * 60 * 1_000,
  interval: '1h',
  /** 最大痛点只支持这几档时间范围；取 24 小时，与驾驶舱那句「24 小时」同窗。 */
  maxPainRange: '24h',
  /** `liquidation/order` 的 pageSize 上限（实测 100 封顶）。 */
  liquidationOrderPageSize: 100,
  /** 卡面与抽屉共用同一份：60 秒内重开不重发（不落库、不参与保留期）。 */
  cacheTtlMs: 60_000,
  whaleMaximumBodyBytes: 1024 * 1024
})

export type CockpitRemoteAsset = 'btc' | 'eth'

/** 0xRouter 传输：`apiKey === ''` 时由装配层决定发不发（没配就是不发）。 */
export type CockpitRemoteRequest = (input: Readonly<{ url: string; apiKey: string; maximumBodyBytes?: number }>) =>
  Promise<Readonly<{ ok: true; body: string } | { ok: false; reason: string }>>

export type CockpitRemoteDeps = Readonly<{
  request: CockpitRemoteRequest
  getApiKey: () => Promise<string>
  now?: () => number
  log?: (entry: Readonly<{
    marker: 'MI_COCKPIT_READ_FAILED'
    endpoint: CockpitRemoteEndpoint
    reasonCode: 'http-429' | 'http-4xx' | 'http-5xx' | 'network' | 'parse' | 'missing-key'
    detail?: string
  }>) => void
}>

export type CockpitRemoteEndpoint =
  | 'net-position' | 'liquidation-buckets' | 'liquidation-orders'
  | 'max-pain' | 'whale-position' | 'arbitrage' | 'basis' | 'funding'

/** 端点的读数形状与读口契约一致；读不到一律 `undefined`。 */
export type CockpitRemote = Readonly<{
  netPosition: (input: Readonly<{ asset: CockpitRemoteAsset; asOf: string }>) => Promise<readonly NetPositionPoint[] | undefined>
  liquidationBuckets: (input: Readonly<{ asset: CockpitRemoteAsset; asOf: string }>) => Promise<readonly LiquidationBucketPoint[] | undefined>
  liquidationOrders: (input: Readonly<{ asset: CockpitRemoteAsset; asOf: string }>) => Promise<readonly LiquidationOrder[] | undefined>
  maxPain: (input: Readonly<{ asset: CockpitRemoteAsset; asOf: string }>) => Promise<MaxPainSnapshot | undefined>
  /** 只回本页资产的仓位；链上快照是全币种的（一次请求服务两个币）。 */
  whale: (input: Readonly<{ asset: CockpitRemoteAsset; asOf: string }>) => Promise<readonly WhalePosition[] | undefined>
  basis: (input: Readonly<{ asset: CockpitRemoteAsset; asOf: string }>) => Promise<BasisSnapshot | undefined>
  arbitrage: (input: Readonly<{ asset: CockpitRemoteAsset; asOf: string }>) => Promise<Readonly<{ venues: Readonly<Record<string, number>> }> | undefined>
  /** 币安当期费率（%/8h）：读口要它来算跨所价差与中性区判定。 */
  binanceFundingPercent8h: (input: Readonly<{ asset: CockpitRemoteAsset; asOf: string }>) => Promise<number | undefined>
  /** 币安 premiumIndex 全量读数（X4）：nextFundingTime + 预估费率 + 当期费率；同一份解析。 */
  binancePremiumIndex: (input: Readonly<{ asset: CockpitRemoteAsset; asOf: string }>) => Promise<PremiumIndexSnapshot | undefined>
  /**
   * 最近一次失败的读法（端点 + 原因码）。采集轮只有它能分清「被限流」与「真读不到」：
   * 前者退避后重试一次，后者重试也只是白花额度。
   */
  lastFailure: () => Readonly<{ endpoint: CockpitRemoteEndpoint; reasonCode: string }> | undefined
}>

function reasonCodeOf(reason: string): 'http-429' | 'http-4xx' | 'http-5xx' | 'network' {
  if (reason === 'http-429') return 'http-429'
  const http = /^http-(\d{3})$/.exec(reason)
  if (http !== null) {
    const status = Number(http[1])
    if (status === 429) return 'http-429'
    if (status >= 500) return 'http-5xx'
    if (status >= 400) return 'http-4xx'
  }
  return 'network'
}

const HOUR_MS = 60 * 60 * 1_000

/** 24 小时整点窗口：末点对齐整小时，起点往前推 24 根（源按秒收）。 */
export function cockpitWindow(asOf: string): Readonly<{ startTime: number; endTime: number }> | undefined {
  const end = Date.parse(asOf)
  if (!Number.isFinite(end)) return undefined
  const endMs = Math.floor(end / HOUR_MS) * HOUR_MS
  return Object.freeze({
    startTime: Math.floor((endMs - cockpitRemotePolicy.windowMs) / 1_000),
    endTime: Math.floor(endMs / 1_000)
  })
}

/** 按币过滤多币种响应：字段名在 `coin` / `symbol` 之间，值可能是 `BTC` 也可能是 `BTCUSDT`。 */
export function rowsForCoin(payload: unknown, coin: string): readonly unknown[] | undefined {
  const rows = rowsOf(payload)
  if (rows === undefined) return undefined
  const upper = coin.toUpperCase()
  const mine = rows.filter((row) => coinOf(row) === upper)
  // 一条都没有但要分两类：响应里带币种字段（只是没有本币）→ 空；不带币种字段 → 形状不合。
  if (mine.length > 0) return mine
  return rows.some((row) => coinOf(row) !== undefined) ? [] : undefined
}

function rowsOf(payload: unknown): readonly unknown[] | undefined {
  if (Array.isArray(payload)) return payload
  if (payload === null || typeof payload !== 'object') return undefined
  const top = payload as Record<string, unknown>
  if (Array.isArray(top.data)) return top.data
  const data = top.data
  if (data !== null && typeof data === 'object') {
    const nested = data as Record<string, unknown>
    if (Array.isArray(nested.list)) return nested.list
    if (Array.isArray(nested.data)) return nested.data
  }
  if (Array.isArray(top.list)) return top.list
  return undefined
}

function coinOf(row: unknown): string | undefined {
  if (row === null || typeof row !== 'object') return undefined
  const entry = row as Record<string, unknown>
  for (const key of ['coin', 'symbol', 'pair'] as const) {
    const value = entry[key]
    if (typeof value !== 'string' || value === '') continue
    const upper = value.toUpperCase()
    // `BTCUSDT` / `BTC-USDT` 都归到 `BTC`。
    return upper.replace(/[-_/]?(USDT|USDC|BUSD|USD)$/, '')
  }
  return undefined
}

export function createCockpitRemote(deps: CockpitRemoteDeps): CockpitRemote {
  const now = deps.now ?? Date.now
  const log = deps.log
  let lastFailure: Readonly<{ endpoint: CockpitRemoteEndpoint; reasonCode: string }> | undefined

  function logFailure(endpoint: CockpitRemoteEndpoint, reasonCode: 'http-429' | 'http-4xx' | 'http-5xx' | 'network' | 'parse' | 'missing-key', detail?: string): void {
    lastFailure = Object.freeze({ endpoint, reasonCode })
    log?.({ marker: 'MI_COCKPIT_READ_FAILED', endpoint, reasonCode, ...(detail === undefined ? {} : { detail }) })
  }

  async function readJson(
    endpoint: CockpitRemoteEndpoint,
    url: string,
    options?: Readonly<{ authenticated?: boolean; maximumBodyBytes?: number }>
  ): Promise<unknown | undefined> {
    const authenticated = options?.authenticated !== false
    let apiKey = ''
    if (authenticated) {
      try { apiKey = await deps.getApiKey() } catch { logFailure(endpoint, 'missing-key'); return undefined }
      if (apiKey === '') { logFailure(endpoint, 'missing-key'); return undefined }
    }
    let body: string
    try {
      const result = await deps.request({
        url, apiKey,
        ...(options?.maximumBodyBytes === undefined ? {} : { maximumBodyBytes: options.maximumBodyBytes })
      })
      if (!result.ok) { logFailure(endpoint, reasonCodeOf(result.reason), result.reason); return undefined }
      body = result.body
    } catch { logFailure(endpoint, 'network'); return undefined }
    try { return JSON.parse(body) as unknown } catch { logFailure(endpoint, 'parse'); return undefined }
  }

  /** 60 秒进程内缓存：同一个键只发一次（卡面与抽屉共用同一份读数）。 */
  const cache = new Map<string, Readonly<{ at: number; value: unknown }>>()
  async function cached<T>(key: string, read: () => Promise<T | undefined>): Promise<T | undefined> {
    const hit = cache.get(key)
    const at = now()
    if (hit !== undefined && at - hit.at < cockpitRemotePolicy.cacheTtlMs) return hit.value as T
    const value = await read()
    if (value !== undefined) cache.set(key, { at, value })
    return value
  }

  function seriesUrl(path: string, asset: CockpitRemoteAsset, asOf: string): string | undefined {
    const window = cockpitWindow(asOf)
    if (window === undefined) return undefined
    const query = new URLSearchParams({
      cexname: cockpitRemotePolicy.cex,
      pair: cockpitRemotePolicy.pairByAsset[asset],
      interval: cockpitRemotePolicy.interval,
      startTime: String(window.startTime),
      endTime: String(window.endTime)
    })
    return `${cockpitRemotePolicy.baseUrl}${path}?${query.toString()}`
  }

  function ok<T>(state: Readonly<{ state: 'available'; value: T } | { state: 'empty' } | { state: 'unavailable' }>): T | undefined {
    return state.state === 'available' ? state.value : undefined
  }

  return {
    lastFailure: () => lastFailure,

    async netPosition({ asset, asOf }) {
      const url = seriesUrl(cockpitRemotePolicy.paths.netPosition, asset, asOf)
      if (url === undefined) return undefined
      const payload = await readJson('net-position', url)
      if (payload === undefined) return undefined
      return ok(parseNetPositionV2(payload))
    },

    async liquidationBuckets({ asset, asOf }) {
      const url = seriesUrl(cockpitRemotePolicy.paths.liquidationBuckets, asset, asOf)
      if (url === undefined) return undefined
      const payload = await readJson('liquidation-buckets', url)
      if (payload === undefined) return undefined
      return ok(parseLiquidationBuckets(payload))
    },

    async liquidationOrders({ asset }) {
      const query = new URLSearchParams({
        volUsd: '100000',
        coin: cockpitRemotePolicy.coinByAsset[asset],
        cexname: cockpitRemotePolicy.cex,
        pageNum: '1',
        pageSize: String(cockpitRemotePolicy.liquidationOrderPageSize)
      })
      const payload = await readJson('liquidation-orders',
        `${cockpitRemotePolicy.baseUrl}${cockpitRemotePolicy.paths.liquidationOrders}?${query.toString()}`)
      if (payload === undefined) return undefined
      return ok(parseLiquidationOrders(payload))
    },

    async maxPain({ asset }) {
      // 缓存键里**不带币**：这个端点一次回全币种，带币就会为第二只表再打一次额度。
      const rows = await cached('max-pain', async () => {
        const query = new URLSearchParams({ range: cockpitRemotePolicy.maxPainRange })
        const payload = await readJson('max-pain',
          `${cockpitRemotePolicy.baseUrl}${cockpitRemotePolicy.paths.maxPain}?${query.toString()}`)
        if (payload === undefined) return undefined
        // 缓存**未按币过滤**的整份：缓存里放过滤结果，第二个币就会读到第一个币的行。
        return rowsOf(payload)
      })
      if (rows === undefined || rows.length === 0) return undefined
      const mine = rowsForCoin({ data: rows }, cockpitRemotePolicy.coinByAsset[asset])
      if (mine === undefined || mine.length === 0) return undefined
      return ok(parseMaxPain({ data: mine }))
    },

    async whale({ asset }) {
      const all = await cached('whale-position', async () => {
        const payload = await readJson('whale-position',
          `${cockpitRemotePolicy.baseUrl}${cockpitRemotePolicy.paths.whalePosition}`,
          { maximumBodyBytes: cockpitRemotePolicy.whaleMaximumBodyBytes })
        if (payload === undefined) return undefined
        return ok(parseWhalePositions(payload))
      })
      if (all === undefined) return undefined
      const coin = cockpitRemotePolicy.coinByAsset[asset]
      const mine = all.filter((position) => coinOf(position) === coin)
      return mine.length === 0 ? undefined : Object.freeze(mine)
    },

    async basis({ asset }) {
      return cached(`basis:${asset}`, async () => {
        const query = new URLSearchParams({
          pair: cockpitRemotePolicy.pairByAsset[asset],
          contractType: 'PERPETUAL',
          period: '5m',
          limit: '1'
        })
        const payload = await readJson('basis',
          `${cockpitRemotePolicy.binance.basis}?${query.toString()}`, { authenticated: false })
        if (payload === undefined) return undefined
        return ok(parseBasisSnapshot(payload))
      })
    },

    async arbitrage({ asset }) {
      return cached(`arbitrage:${asset}`, async () => {
        const query = new URLSearchParams({ cexname: 'all' })
        const payload = await readJson('arbitrage',
          `${cockpitRemotePolicy.baseUrl}${cockpitRemotePolicy.paths.arbitrage}?${query.toString()}`)
        if (payload === undefined) return undefined
        const parsed: readonly ArbitrageRow[] = ok(parseFundingArbitrage(payload)) ?? []
        const mine = parsed.filter((row) => coinOf(row) === cockpitRemotePolicy.coinByAsset[asset])
        if (mine.length === 0) return undefined
        const venues: Record<string, number> = {}
        // 同一所多条（不同合约）取第一条：跨所价差的用途是「最大与最小之差」，同所重复会把它放大。
        for (const row of mine) if (venues[row.exchangeName] === undefined) venues[row.exchangeName] = row.fundingRatePct / 100
        return { venues: Object.freeze(venues) }
      })
    },

    async binancePremiumIndex({ asset }) {
      return cached(`premium-index:${asset}`, async () => {
        const query = new URLSearchParams({ symbol: cockpitRemotePolicy.pairByAsset[asset] })
        const payload = await readJson('funding',
          `${cockpitRemotePolicy.binance.premiumIndex}?${query.toString()}`, { authenticated: false })
        if (payload === undefined) return undefined
        return ok(parsePremiumIndexSnapshot(payload))
      })
    },

    async binanceFundingPercent8h({ asset }) {
      const reading = await cached(`premium-index:${asset}`, async () => {
        const query = new URLSearchParams({ symbol: cockpitRemotePolicy.pairByAsset[asset] })
        const payload = await readJson('funding',
          `${cockpitRemotePolicy.binance.premiumIndex}?${query.toString()}`, { authenticated: false })
        if (payload === undefined) return undefined
        return ok(parsePremiumIndexSnapshot(payload))
      })
      return reading?.lastFundingRatePercent8h
    }
  }
}
