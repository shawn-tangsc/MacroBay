/**
 * R5 分位读数的「期次」补充：derivatives 的 analyzeExtras 对分位 blocks 的 observedAt 是查询时刻
 * （`derivativesAnalysisExtrasQuery.ts` percentileReading: observedAt: asOf），不是底层数据期次。
 * 监听按「同一期只触发一次」判定，需从同源仓序列取各指标自身的最近期次：
 * - 资金费率：`queryFundingRateHistory` 最新结算点 observedAt；
 * - OI 4h/24h 分位：`queryOpenInterestHistory` 最新点 observedAt；
 * - 多空比 topPositions 分位：`queryLongShortRatio` 最新 topPositions 点 observedAt。
 * 只读同源读口、不重算分位值；取不到期次的指标由监听器跳过（不按查询时刻伪造新期）。
 */
type AnyReadPort = Readonly<Record<string, unknown>>
type Lookup = Readonly<{ get: <T = unknown>(capabilityId: string) => T | undefined }>

function fnOf<T>(value: unknown): T | undefined {
  return typeof value === 'function' ? value as T : undefined
}

function portOf<T>(lookup: Lookup, capabilityId: string): T | undefined {
  try {
    return lookup.get<T>(capabilityId)
  } catch {
    return undefined
  }
}

function latestObservedAt(points: unknown): string | undefined {
  if (!Array.isArray(points)) return undefined
  let latest: string | undefined
  for (const point of points) {
    if (point === null || typeof point !== 'object') continue
    const raw = (point as { observedAt?: unknown }).observedAt
    if (typeof raw !== 'string') continue
    const ms = Date.parse(raw)
    if (!Number.isFinite(ms)) continue
    const iso = new Date(ms).toISOString()
    if (latest === undefined || ms > Date.parse(latest)) latest = iso
  }
  return latest
}

export async function withPercentilePeriods(
  lookup: Lookup,
  asOf: string,
  extras: unknown
): Promise<unknown> {
  if (extras === null || typeof extras !== 'object') return extras
  const percentiles = (extras as { percentiles?: Record<string, unknown> }).percentiles
  if (percentiles === undefined || percentiles === null || typeof percentiles !== 'object'
    || percentiles.state !== 'available') return extras
  const derivatives = portOf<AnyReadPort>(lookup, 'derivatives')
  if (derivatives === undefined) return extras
  const funding = derivatives.funding as AnyReadPort | undefined
  const queryFunding = fnOf<(input: { asOf: string }) => Promise<unknown>>(funding?.queryFundingRateHistory)
  const queryOi = fnOf<(input: { asOf: string; window: '24h' }) => Promise<unknown>>(funding?.queryOpenInterestHistory)
  const queryRatio = fnOf<(input: { asOf: string; asset: 'btc' | 'eth' }) => Promise<unknown>>(derivatives?.queryLongShortRatio)

  const fundingPeriods: Record<'btc' | 'eth', string | undefined> = { btc: undefined, eth: undefined }
  const oiPeriods: Record<'btc' | 'eth', string | undefined> = { btc: undefined, eth: undefined }
  const ratioPeriods: Record<'btc' | 'eth', string | undefined> = { btc: undefined, eth: undefined }
  try {
    if (queryFunding !== undefined) {
      const result = await queryFunding({ asOf }) as { state?: string; btc?: unknown; eth?: unknown }
      if (result?.state === 'available') {
        fundingPeriods.btc = latestObservedAt(result.btc)
        fundingPeriods.eth = latestObservedAt(result.eth)
      }
    }
  } catch { /* 期次取不到时该指标不参与 R5 期次判定 */ }
  try {
    if (queryOi !== undefined) {
      const result = await queryOi({ asOf, window: '24h' }) as { state?: string; btc?: unknown; eth?: unknown }
      if (result?.state === 'available') {
        oiPeriods.btc = latestObservedAt(result.btc)
        oiPeriods.eth = latestObservedAt(result.eth)
      }
    }
  } catch { /* 同上 */ }
  for (const asset of ['btc', 'eth'] as const) {
    try {
      if (queryRatio === undefined) continue
      const result = await queryRatio({ asOf, asset }) as {
        state?: string
        points?: { topPositions?: unknown }
      }
      if (result?.state === 'available') ratioPeriods[asset] = latestObservedAt(result.points?.topPositions)
    } catch { /* 同上 */ }
  }

  const withPeriods = <T extends Record<string, unknown>>(asset: 'btc' | 'eth', raw: T | undefined): T | undefined => {
    if (raw === undefined || raw.state !== 'available') return raw
    return {
      ...raw,
      periodByMetric: {
        ...(fundingPeriods[asset] === undefined ? {} : { fundingRatePercentile: fundingPeriods[asset] }),
        ...(oiPeriods[asset] === undefined ? {} : {
          openInterestChange4hPercentile: oiPeriods[asset],
          openInterestChange24hPercentile: oiPeriods[asset]
        }),
        ...(ratioPeriods[asset] === undefined ? {} : { ratioTopPositionsPercentile: ratioPeriods[asset] })
      }
    }
  }
  return {
    ...(extras as Record<string, unknown>),
    percentiles: {
      ...percentiles,
      btc: withPeriods('btc', percentiles.btc as Record<string, unknown> | undefined),
      eth: withPeriods('eth', percentiles.eth as Record<string, unknown> | undefined)
    }
  }
}
