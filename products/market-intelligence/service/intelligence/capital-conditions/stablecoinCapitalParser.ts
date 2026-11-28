import { capitalConditionsDailyFlowPolicy } from '../../../contracts/intelligenceQueryContracts'
import type { StablecoinSeriesSnapshot } from '../../../contracts/stablecoinDailySeries'

export const coreStablecoinIdentityPolicy = Object.freeze({
  sourceId: 'defillama-stablecoins',
  assets: [
    { assetId: '1', symbol: 'USDT', pegType: 'peggedUSD', pegMechanism: 'fiat-backed' },
    { assetId: '2', symbol: 'USDC', pegType: 'peggedUSD', pegMechanism: 'fiat-backed' }
  ],
  usdPegType: 'peggedUSD',
  unavailableFailureCode: 'core-stablecoin-invalid'
} as const)

/**
 * 只用来认「这批资产是 USDT / USDC 且没换锚」——**数字一个都不从这里取**（用户 2026-11-25：
 * 总供给与 1D/7D/30D 全部由逐日序列派生）。源端的 `circulating` 与三个 prev 字段在这一处不再使用。
 */
export const coreStablecoinIdentityFields = Object.freeze({ usdField: 'peggedUSD' })

/** 一天：净流（供给差）**和**那天收盘时的总供给。总供给是表里「总供给」与百分比分母的唯一出处。 */
export type StablecoinDailyFlow = Readonly<{ tradingDate: string; netFlowUsd: number; totalUsd: number }>

/**
 * 快照的数值部分由 `snapshotFromStablecoinSeries` 派生（窗口不足的字段缺席），这里加上序列本身，
 * 以及**盘中**总供给（`liveTotalUsd`：只给「今日盘中」那一行显示，不参与结算与变更判断）。
 */
export type StablecoinCapitalSnapshot = Readonly<StablecoinSeriesSnapshot & {
  dailyFlows?: readonly StablecoinDailyFlow[]
  liveTotalUsd?: number
}>

export type StablecoinCapitalParseResult =
  /**
   * `liveTotalUsd` 是**盘中**总供给（源端每个资产的 `circulating.peggedUSD` 求和），只供「今日盘中」
   * 那一行显示（用户 2026-11-28：「只要数据能拿到，就显示」）。它**不参与**「数据是否变化」的判断，
   * 也不进「7 根柱 = 7D」那条不变式——那两个数只认已结算的逐日序列。
   *
   * 任何一个资产报不出合规的数就**整条不给**：拿部分和冒充总数，等于又造一个和官网对不上的数。
   */
  | Readonly<{ state: 'available'; liveTotalUsd?: number }>
  | Readonly<{ state: 'unavailable'; failureCode: typeof coreStablecoinIdentityPolicy.unavailableFailureCode }>

export function parseStablecoinCapitalSnapshot(payload: unknown): StablecoinCapitalParseResult {
  try {
    const assets = readAssets(payload)
    if (!assets) return unavailable()
    const core = coreStablecoinIdentityPolicy.assets.map((identity) => {
      const matches = assets.filter((asset) => readAssetId(asset) === identity.assetId)
      return matches.length === 1 && matchesIdentity(matches[0], identity)
    })
    // 身份不对（少一只、重复、换锚、换符号）就是另一个源，判这一版不可用。
    if (!core.every(Boolean)) return unavailable()
    const liveTotalUsd = sumLiveUsd(assets)
    return Object.freeze({ state: 'available' as const, ...(liveTotalUsd === undefined ? {} : { liveTotalUsd }) })
  } catch {
    return unavailable()
  }
}

export function parseStablecoinDailyHistory(payload: unknown, now: string): readonly StablecoinDailyFlow[] | undefined {
  try {
    if (!isCanonicalUtcMillis(now) || !Array.isArray(payload)) return undefined
    const currentDay = now.slice(0, 10)
    const rows = payload.map((value) => {
      const record = safeRecord(value)
      const date = record && readValue(record, 'date')
      const totals = record && safeRecord(readValue(record, 'totalCirculatingUSD'))
      const total = totals && readValue(totals, 'peggedUSD')
      if (!record || !totals || !isValidUsd(total) ||
        typeof date !== 'string' || !/^\d+$/.test(date)) return undefined
      const epochSeconds = Number(date)
      if (!Number.isSafeInteger(epochSeconds)) return undefined
      const instant = epochSeconds * 1_000
      const tradingDate = new Date(instant).toISOString().slice(0, 10)
      if (new Date(`${tradingDate}T00:00:00.000Z`).getTime() !== instant) return undefined
      return { tradingDate, total }
    })
    if (rows.some((row) => !row)) return undefined
    const parsedRows = rows as readonly { tradingDate: string; total: number }[]
    for (let index = 1; index < parsedRows.length; index += 1) {
      if (parsedRows[index - 1]!.tradingDate >= parsedRows[index]!.tradingDate) return undefined
    }
    if (parsedRows.some((row) => row.tradingDate > currentDay)) return undefined
    // One to four complete days are still real readings: keep them so the card can say how many
    // it has. The chart decides separately whether that is enough days to draw.
    const complete = parsedRows.filter((row) => row.tradingDate < currentDay)
    for (let index = 1; index < complete.length; index += 1) {
      const previous = complete[index - 1]!
      const current = complete[index]!
      if (previous.tradingDate >= current.tradingDate || Date.parse(`${current.tradingDate}T00:00:00.000Z`) - Date.parse(`${previous.tradingDate}T00:00:00.000Z`) !== capitalConditionsDailyFlowPolicy.dayMilliseconds) return undefined
    }
    // 每条真差值都要**它前一天**的 total 当基线，所以多留一天：`maximumRows` 条差值 = `maximumRows + 1`
    // 个 total。留少了 30 日窗口就永远凑不满（要 31 条差值），表格会一直显示「数据不足」。
    //
    // 沿革（别让它成为无人认领的代码）：这段「多留一天当基线、基线日不进序列」最早出现在
    // `58c05e2b6` 同一份工作区里、作者未留名，不是这条线自己的改动。当时逐步核过它与 `totalUsd` /
    // 31 根柱的口径一致（差值之和 = 末值减起点），就随那一笔一起提交了；之后统一那笔又把它收进
    // `contracts/stablecoinDailySeries.ts` 的唯一实现。要改这里，先守住「柱之和 = 窗口差」这个不变式。
    const baselineIndex = Math.max(0, complete.length - (capitalConditionsDailyFlowPolicy.maximumRows + 1))
    const baseline = complete[baselineIndex]
    const selected = complete.slice(baselineIndex + 1)
    if (!baseline) return Object.freeze([])
    return Object.freeze(selected.map((row, index) => Object.freeze({
      tradingDate: row.tradingDate,
      // 没有前一天 total 的那一天**丢掉**，不写 `total − total`：0 是「那天净流是零」这个真实读数，
      // 不是「没得比」。留一个假零会让 1D/7D 的求和多出一根柱、也让「7 根之和 = 7D」对不上。
      netFlowUsd: row.total - (index === 0 ? baseline.total : selected[index - 1]!.total),
      totalUsd: row.total
    })))
  } catch {
    return undefined
  }
}

/**
 * 盘中总供给：**美元锚**稳定币（`pegType === 'peggedUSD'`）的 `circulating.peggedUSD` 之和。
 *
 * 两件不许混的事：
 * 1. **只算美元锚**。清单里还有 peggedEUR / peggedJPY 这类，它们的 `circulating.peggedUSD` 本来就不存在；
 *    把它们算进「全有才算」，整条会被一个欧元币卡成「拿不到」（真机上第一次就是这么空的）。
 * 2. **美元锚那批全有才算**。任何一个没有合规的数就返回 undefined——「拿不到」不许变成「少算了一部分的总数」。
 */
function sumLiveUsd(assets: readonly Record<string, unknown>[]): number | undefined {
  let total = 0
  let counted = 0
  for (const asset of assets) {
    if (readValue(asset, 'pegType') !== coreStablecoinIdentityPolicy.usdPegType) continue
    const circulating = safeRecord(readValue(asset, 'circulating'))
    const usd = circulating === undefined ? undefined : readValue(circulating, coreStablecoinIdentityFields.usdField)
    if (typeof usd !== 'number' || !Number.isFinite(usd) || usd < 0) return undefined
    total += usd
    counted += 1
    if (!Number.isFinite(total) || total > Number.MAX_SAFE_INTEGER) return undefined
  }
  return counted > 0 && total > 0 ? total : undefined
}

function readAssets(payload: unknown): readonly Record<string, unknown>[] | undefined {
  const body = safeRecord(payload)
  const assets = body && readValue(body, 'peggedAssets')
  return Array.isArray(assets) && assets.every((asset) => safeRecord(asset))
    ? assets as readonly Record<string, unknown>[]
    : undefined
}

function matchesIdentity(asset: Record<string, unknown>, identity: typeof coreStablecoinIdentityPolicy.assets[number]): boolean {
  return readAssetId(asset) === identity.assetId &&
    readValue(asset, 'symbol') === identity.symbol &&
    readValue(asset, 'pegType') === identity.pegType &&
    readValue(asset, 'pegMechanism') === identity.pegMechanism
}

function readAssetId(asset: Record<string, unknown>): string | undefined {
  const id = readValue(asset, 'id')
  return (typeof id === 'number' && Number.isSafeInteger(id) && id >= 0) || (typeof id === 'string' && /^(?:0|[1-9][0-9]*)$/.test(id))
    ? String(id)
    : undefined
}





function isValidUsd(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= Number.MAX_SAFE_INTEGER
}

function isCanonicalUtcMillis(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value) && new Date(value).toISOString() === value
}

function safeRecord(value: unknown): Record<string, unknown> | undefined {
  try {
    if (!value || typeof value !== 'object' || Array.isArray(value) || Object.getPrototypeOf(value) !== Object.prototype || Object.getOwnPropertySymbols(value).length !== 0) return undefined
    for (const key of Object.getOwnPropertyNames(value)) {
      const descriptor = Object.getOwnPropertyDescriptor(value, key)
      if (!descriptor || !('value' in descriptor)) return undefined
    }
    return value as Record<string, unknown>
  } catch {
    return undefined
  }
}

function readValue(record: Record<string, unknown>, key: string): unknown {
  const descriptor = Object.getOwnPropertyDescriptor(record, key)
  return descriptor?.enumerable === true && 'value' in descriptor ? descriptor.value : undefined
}

function unavailable(): Extract<StablecoinCapitalParseResult, { state: 'unavailable' }> {
  return Object.freeze({ state: 'unavailable', failureCode: coreStablecoinIdentityPolicy.unavailableFailureCode })
}
