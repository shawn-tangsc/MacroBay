/**
 * 合约驾驶舱读数的契约与解析（2026-12-08）。
 *
 * 三条写法纪律，每条都对着一次真机教训：
 * - **字段按真实响应写**，不按文档猜：`liquidation/aggregated-history` 实际强制要
 *   `symbol`/`pair` 这一条就是从线上打回来的（文档与线上不一致时以线上为准）；
 * - **单位写进字段名**：`*UsdBase` 是币的数量、`*Usd` 是美元额、`*Price` 是报价币价格，
 *   不许出现裸 `amount` / `value`；
 * - **读不到与确实没有分开**：解析失败一律 `unavailable`，空数组是 `empty`。
 */
export type CockpitReadState<T> =
  | Readonly<{ state: 'available'; value: T }>
  | Readonly<{ state: 'empty' }>
  | Readonly<{ state: 'unavailable' }>

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
const numeric = (value: unknown): number | undefined => {
  if (finite(value)) return value
  if (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))) return Number(value)
  return undefined
}
const record = (value: unknown): Record<string, unknown> | undefined =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined

/** 把 `{data: …}` 或直接数组统一成数组；不是数组就判读不到。 */
function rowsOf(payload: unknown): readonly unknown[] | undefined {
  if (Array.isArray(payload)) return payload
  const top = record(payload)
  const data = top?.data
  if (Array.isArray(data)) return data
  const nested = record(data)?.data
  return Array.isArray(nested) ? nested : undefined
}

/** 时间戳：秒或毫秒都见过（net-position/cvd 是秒，爆仓/k线是毫秒）。统一成毫秒。 */
function instantMs(value: unknown): number | undefined {
  const number = numeric(value)
  if (number === undefined || number <= 0) return undefined
  return number < 100_000_000_000 ? number * 1_000 : number
}

// ── 净头寸 v2：`[秒时间戳, 净多, 净空]`（实测形状） ────────────────────────────
export type NetPositionPoint = Readonly<{ bucketMs: number; netLongBase: number; netShortBase: number }>
export function parseNetPositionV2(payload: unknown): CockpitReadState<readonly NetPositionPoint[]> {
  const rows = rowsOf(payload)
  if (rows === undefined) return { state: 'unavailable' }
  const points: NetPositionPoint[] = []
  for (const row of rows) {
    if (!Array.isArray(row) || row.length < 3) return { state: 'unavailable' }
    const bucketMs = instantMs(row[0])
    const netLongBase = numeric(row[1])
    const netShortBase = numeric(row[2])
    if (bucketMs === undefined || netLongBase === undefined || netShortBase === undefined) return { state: 'unavailable' }
    points.push({ bucketMs, netLongBase, netShortBase })
  }
  if (points.length === 0) return { state: 'empty' }
  return { state: 'available', value: Object.freeze(points.sort((left, right) => left.bucketMs - right.bucketMs)) }
}

// ── CVD：`{time, taker_buy_vol, taker_sell_vol, cum_vol_delta}`（秒，base 币） ──
export type CvdPoint = Readonly<{
  bucketMs: number; takerBuyBase: number; takerSellBase: number; cumulativeDeltaBase: number
}>
export function parseCvd(payload: unknown): CockpitReadState<readonly CvdPoint[]> {
  const rows = rowsOf(payload)
  if (rows === undefined) return { state: 'unavailable' }
  const points: CvdPoint[] = []
  for (const row of rows) {
    const entry = record(row)
    if (entry === undefined) return { state: 'unavailable' }
    const bucketMs = instantMs(entry.time)
    const takerBuyBase = numeric(entry.taker_buy_vol)
    const takerSellBase = numeric(entry.taker_sell_vol)
    const cumulativeDeltaBase = numeric(entry.cum_vol_delta)
    if (bucketMs === undefined || takerBuyBase === undefined || takerSellBase === undefined || cumulativeDeltaBase === undefined) {
      return { state: 'unavailable' }
    }
    points.push({ bucketMs, takerBuyBase, takerSellBase, cumulativeDeltaBase })
  }
  if (points.length === 0) return { state: 'empty' }
  return { state: 'available', value: Object.freeze(points.sort((left, right) => left.bucketMs - right.bucketMs)) }
}

// ── 主动买卖（v2 单所）：**单位实测是美元**，键名自带 `_usd`（2026-12-08 实测）
//    `{"time":1794884400,"taker_buy_volume_usd":"281132360.04","taker_sell_volume_usd":"210146524.42"}`
//    所以字段叫 `buyUsd` / `sellUsd`；不给裸 amount/value。──────────────────────
export type TakerVolumePoint = Readonly<{ bucketMs: number; buyUsd: number; sellUsd: number }>
export function parseTakerVolume(payload: unknown): CockpitReadState<readonly TakerVolumePoint[]> {
  const rows = rowsOf(payload)
  if (rows === undefined) return { state: 'unavailable' }
  const points: TakerVolumePoint[] = []
  for (const row of rows) {
    const entry = record(row)
    if (entry === undefined) return { state: 'unavailable' }
    const bucketMs = instantMs(entry.time ?? entry.timestamp)
    const buyUsd = numeric(entry.taker_buy_volume_usd ?? entry.buy_vol ?? entry.aggregated_buy_volume ?? entry.buyVol)
    const sellUsd = numeric(entry.taker_sell_volume_usd ?? entry.sell_vol ?? entry.aggregated_sell_volume ?? entry.sellVol)
    if (bucketMs === undefined || buyUsd === undefined || sellUsd === undefined) return { state: 'unavailable' }
    points.push({ bucketMs, buyUsd, sellUsd })
  }
  if (points.length === 0) return { state: 'empty' }
  return { state: 'available', value: Object.freeze(points.sort((left, right) => left.bucketMs - right.bucketMs)) }
}

// ── 基差（币安 /futures/data/basis）：`timestamp` 毫秒，`basis` 是报价币差额 ────
export type BasisPoint = Readonly<{ bucketMs: number; basisQuote: number; basisRate: number }>
export function parseBasis(payload: unknown): CockpitReadState<readonly BasisPoint[]> {
  const rows = rowsOf(payload)
  if (rows === undefined) return { state: 'unavailable' }
  const points: BasisPoint[] = []
  for (const row of rows) {
    const entry = record(row)
    if (entry === undefined) return { state: 'unavailable' }
    const bucketMs = instantMs(entry.timestamp)
    const basisQuote = numeric(entry.basis)
    const basisRate = numeric(entry.basisRate)
    if (bucketMs === undefined || basisQuote === undefined || basisRate === undefined) return { state: 'unavailable' }
    points.push({ bucketMs, basisQuote, basisRate })
  }
  if (points.length === 0) return { state: 'empty' }
  return { state: 'available', value: Object.freeze(points.sort((left, right) => left.bucketMs - right.bucketMs)) }
}

// ── 基差快照（币安 /futures/data/basis 最后一条）：三个字段一起取，缺一个就整份读不到 ──
export type BasisSnapshot = Readonly<{ basisRate: number; futuresPrice: number; indexPrice: number }>
/**
 * 币安 `premiumIndex`（2026-12-24 X4）：现价/预估费率/基差都从这一份解析，不另写第二份。
 *
 * 预估费率按币安定义：`premium + clamp(interestRate − premium, ±0.05%)`，其中
 * `premium = (markPrice − indexPrice) / indexPrice`；返回百分数（%/8h）。
 * `markPrice/indexPrice/interestRate/nextFundingTime` 缺失时对应字段缺省（老调用只取 lastFundingRate 仍可用）。
 */
export type PremiumIndexSnapshot = Readonly<{
  lastFundingRatePercent8h: number
  observedAtMs: number
  nextFundingTimeMs?: number
  estimatedFundingRatePercent8h?: number
  markPrice?: number
  indexPrice?: number
  interestRate?: number
}>

const FUNDING_INTEREST_RATE_CLAMP = 0.0005

export function parsePremiumIndexSnapshot(payload: unknown): CockpitReadState<PremiumIndexSnapshot> {
  const entry = record(Array.isArray(payload) ? payload[0] : payload)
  if (entry === undefined) return { state: 'unavailable' }
  const lastFundingRate = numeric(entry.lastFundingRate)
  const observedAtMs = numeric(entry.time)
  if (lastFundingRate === undefined || !Number.isFinite(lastFundingRate)
    || observedAtMs === undefined || !Number.isSafeInteger(observedAtMs) || observedAtMs <= 0) {
    return { state: 'unavailable' }
  }
  const markPrice = numeric(entry.markPrice)
  const indexPrice = numeric(entry.indexPrice)
  const interestRate = numeric(entry.interestRate)
  const nextFundingTimeMs = numeric(entry.nextFundingTime)
  const hasEstimated = markPrice !== undefined && indexPrice !== undefined && interestRate !== undefined
    && markPrice > 0 && indexPrice > 0
  const estimatedFundingRatePercent8h = hasEstimated
    ? (() => {
        const premium = (markPrice - indexPrice) / indexPrice
        const clamped = Math.min(FUNDING_INTEREST_RATE_CLAMP, Math.max(-FUNDING_INTEREST_RATE_CLAMP, interestRate - premium))
        return (premium + clamped) * 100
      })()
    : undefined
  return {
    state: 'available',
    value: Object.freeze({
      lastFundingRatePercent8h: lastFundingRate * 100,
      observedAtMs,
      ...(nextFundingTimeMs !== undefined && Number.isSafeInteger(nextFundingTimeMs) && nextFundingTimeMs > 0
        ? { nextFundingTimeMs } : {}),
      ...(estimatedFundingRatePercent8h === undefined ? {} : { estimatedFundingRatePercent8h }),
      ...(markPrice === undefined ? {} : { markPrice }),
      ...(indexPrice === undefined ? {} : { indexPrice }),
      ...(interestRate === undefined ? {} : { interestRate })
    })
  }
}

export function parseBasisSnapshot(payload: unknown): CockpitReadState<BasisSnapshot> {
  const rows = rowsOf(payload)
  if (rows === undefined) return { state: 'unavailable' }
  if (rows.length === 0) return { state: 'empty' }
  // 末条 = 最新那条（币安按 timestamp 升序返回，不另排——排序会把两份实现带进来）。
  const entry = record(rows.at(-1))
  if (entry === undefined) return { state: 'unavailable' }
  const basisRate = numeric(entry.basisRate)
  const futuresPrice = numeric(entry.futuresPrice)
  const indexPrice = numeric(entry.indexPrice)
  if (basisRate === undefined || futuresPrice === undefined || indexPrice === undefined) return { state: 'unavailable' }
  if (!(futuresPrice > 0) || !(indexPrice > 0)) return { state: 'unavailable' }
  return { state: 'available', value: Object.freeze({ basisRate, futuresPrice, indexPrice }) }
}

// ── 爆仓额（aggregated-history）：`time` 毫秒，美元额是**字符串** ──────────────
export type LiquidationBucketPoint = Readonly<{ bucketMs: number; longUsd: number; shortUsd: number }>
export function parseLiquidationBuckets(payload: unknown): CockpitReadState<readonly LiquidationBucketPoint[]> {
  const rows = rowsOf(payload)
  if (rows === undefined) return { state: 'unavailable' }
  const points: LiquidationBucketPoint[] = []
  for (const row of rows) {
    const entry = record(row)
    if (entry === undefined) return { state: 'unavailable' }
    const bucketMs = instantMs(entry.time)
    const longUsd = numeric(entry.long_liquidation_usd)
    const shortUsd = numeric(entry.short_liquidation_usd)
    if (bucketMs === undefined || longUsd === undefined || shortUsd === undefined) return { state: 'unavailable' }
    points.push({ bucketMs, longUsd, shortUsd })
  }
  if (points.length === 0) return { state: 'empty' }
  return { state: 'available', value: Object.freeze(points.sort((left, right) => left.bucketMs - right.bucketMs)) }
}

// ── 爆仓单（order）：`side` 数字 1/2 实测；`volUsd` 是美元额 ──────────────────
export type LiquidationOrder = Readonly<{
  createdAtMs: number; price: number; qtyBase: number; volUsd: number
  side: 'long' | 'short'; cexname: string
}>
export function parseLiquidationOrders(payload: unknown): CockpitReadState<readonly LiquidationOrder[]> {
  const rows = rowsOf(payload)
  if (rows === undefined) return { state: 'unavailable' }
  const orders: LiquidationOrder[] = []
  for (const row of rows) {
    const entry = record(row)
    if (entry === undefined) return { state: 'unavailable' }
    const createdAtMs = instantMs(entry.createTime ?? entry.turnoverTime)
    const price = numeric(entry.price)
    const qtyBase = numeric(entry.qty ?? entry.amount)
    const volUsd = numeric(entry.volUsd)
    const sideRaw = entry.side
    const side = sideRaw === 'long' || sideRaw === 1 ? 'long' : sideRaw === 'short' || sideRaw === 2 ? 'short' : undefined
    const cexname = typeof entry.cexname === 'string' ? entry.cexname : undefined
    if (createdAtMs === undefined || price === undefined || qtyBase === undefined
      || volUsd === undefined || side === undefined || cexname === undefined) return { state: 'unavailable' }
    orders.push({ createdAtMs, price, qtyBase, volUsd, side, cexname })
  }
  if (orders.length === 0) return { state: 'empty' }
  // 金额降序：界面第一行就是“最近 100 条里最大的一笔”。
  return { state: 'available', value: Object.freeze([...orders].sort((left, right) => right.volUsd - left.volUsd)) }
}

// ── 最大痛点：`maxLongLiquidationLevel/Price`、`maxShort…`、`longRisk/shortRisk` ──
export type MaxPainSnapshot = Readonly<{
  maxLongLevelUsd: number; maxLongPrice: number
  maxShortLevelUsd: number; maxShortPrice: number
  longRisk: number; shortRisk: number
}>
export function parseMaxPain(payload: unknown): CockpitReadState<MaxPainSnapshot> {
  const rows = rowsOf(payload)
  if (rows === undefined || rows.length === 0) return rows === undefined ? { state: 'unavailable' } : { state: 'empty' }
  // 一档一行；取“多单爆仓金额最大”的那一档作为快照（与驾驶舱那句“最大痛点”一致）。
  let best: MaxPainSnapshot | undefined
  for (const row of rows) {
    const entry = record(row)
    if (entry === undefined) return { state: 'unavailable' }
    const maxLongLevelUsd = numeric(entry.maxLongLiquidationLevel)
    const maxLongPrice = numeric(entry.maxLongLiquidationPrice)
    const maxShortLevelUsd = numeric(entry.maxShortLiquidationLevel)
    const maxShortPrice = numeric(entry.maxShortLiquidationPrice)
    const longRisk = numeric(entry.longRisk)
    const shortRisk = numeric(entry.shortRisk)
    if (maxLongLevelUsd === undefined || maxLongPrice === undefined || maxShortLevelUsd === undefined
      || maxShortPrice === undefined || longRisk === undefined || shortRisk === undefined) return { state: 'unavailable' }
    const candidate = { maxLongLevelUsd, maxLongPrice, maxShortLevelUsd, maxShortPrice, longRisk, shortRisk }
    if (best === undefined || candidate.maxLongLevelUsd + candidate.maxShortLevelUsd > best.maxLongLevelUsd + best.maxShortLevelUsd) {
      best = candidate
    }
  }
  return best === undefined ? { state: 'empty' } : { state: 'available', value: Object.freeze(best) }
}

// ── 鲸鱼持仓（Hyperliquid）：`size` 正负即方向，含开仓价与杠杆 ─────────────────
export type WhalePosition = Readonly<{
  coin: string; userId: string; direction: 'long' | 'short'
  entryPrice: number; leverage: number; liquidationPrice: number
  sizeBase: number; positionUsd: number; marginUsd: number
}>
export function parseWhalePositions(payload: unknown): CockpitReadState<readonly WhalePosition[]> {
  const rows = rowsOf(payload)
  if (rows === undefined) return { state: 'unavailable' }
  const positions: WhalePosition[] = []
  for (const row of rows) {
    const entry = record(row)
    if (entry === undefined) return { state: 'unavailable' }
    const entryPrice = numeric(entry.entryPrice)
    const leverage = numeric(entry.leverage)
    const size = numeric(entry.size)
    const positionUsd = numeric(entry.positionUsd)
    const marginUsd = numeric(entry.margin)
    const liquidationPrice = numeric(entry.liquidationPrice)
    const coin = typeof entry.coin === 'string' ? entry.coin : undefined
    const userId = typeof entry.userId === 'string' ? entry.userId : undefined
    if (entryPrice === undefined || leverage === undefined || size === undefined || positionUsd === undefined
      || marginUsd === undefined || liquidationPrice === undefined || coin === undefined || userId === undefined) {
      return { state: 'unavailable' }
    }
    positions.push({
      coin, userId, direction: size < 0 ? 'short' : 'long', entryPrice, leverage,
      liquidationPrice, sizeBase: Math.abs(size), positionUsd, marginUsd
    })
  }
  if (positions.length === 0) return { state: 'empty' }
  return { state: 'available', value: Object.freeze(positions) }
}

// ── 跨所费率（arbitrage 快照）：`fundingRate` 是小数，转百分数 ────────────────
export type ArbitrageRow = Readonly<{ symbol: string; exchangeName: string; fundingRatePct: number; threeDayPct: number }>
export function parseFundingArbitrage(payload: unknown): CockpitReadState<readonly ArbitrageRow[]> {
  const rows = rowsOf(payload)
  if (rows === undefined) return { state: 'unavailable' }
  const parsed: ArbitrageRow[] = []
  for (const row of rows) {
    const entry = record(row)
    if (entry === undefined) return { state: 'unavailable' }
    const fundingRate = numeric(entry.fundingRate)
    const threeDay = numeric(entry.threeDayFundingRate)
    const symbol = typeof entry.symbol === 'string' ? entry.symbol : undefined
    const exchangeName = typeof entry.exchangeName === 'string' ? entry.exchangeName : undefined
    if (fundingRate === undefined || threeDay === undefined || symbol === undefined || exchangeName === undefined) {
      return { state: 'unavailable' }
    }
    parsed.push({ symbol, exchangeName, fundingRatePct: fundingRate * 100, threeDayPct: threeDay * 100 })
  }
  if (parsed.length === 0) return { state: 'empty' }
  return { state: 'available', value: Object.freeze(parsed) }
}
