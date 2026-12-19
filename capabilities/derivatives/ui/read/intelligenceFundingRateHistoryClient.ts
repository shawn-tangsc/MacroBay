import { invokeRegisteredMethod } from '@platform/desktop/ipc/invokeRegisteredMethod'
import { isUtcDayCloseSeries } from '@platform/time/utcDayCloseSeries'
import { DERIVATIVES_PUBLIC_QUERY_METHODS } from '../../contracts/publicQueryMethods'
import {
  fundingRateHistoryPolicy,
  isCanonicalFundingRateHistoryTime,
  isFundingRateHistoryRate,
  type FundingRateDayCloses,
  type FundingRateHistoryResult
} from '../../contracts/fundingRateHistoryContracts'

export const intelligenceFundingRateHistoryClient = {
  async query(input: { asOf: string; includeDailyCloses?: boolean }): Promise<FundingRateHistoryResult> {
    try {
      if (!isCanonicalFundingRateHistoryTime(input.asOf)) return unavailable()
      const value = await invokeRegisteredMethod(DERIVATIVES_PUBLIC_QUERY_METHODS.queryFundingRateHistory, input)
      if (isExact(value, ['state', 'asOf', 'btc', 'eth']) && value.state === 'available' && value.asOf === input.asOf) {
        const btc = rows(value.btc); const eth = rows(value.eth)
        if (btc && eth) return { state: 'available', asOf: input.asOf, btc, eth }
      }
      // 带日收盘的那一版是第二个合法形状：多出来的那一段自己要过校验，缺了不许补。
      if (isExact(value, ['state', 'asOf', 'btc', 'eth', 'dailyCloses']) && value.state === 'available' && value.asOf === input.asOf) {
        const btc = rows(value.btc); const eth = rows(value.eth)
        const dailyCloses = dayCloses(value.dailyCloses)
        if (btc && eth && dailyCloses) return { state: 'available', asOf: input.asOf, btc, eth, dailyCloses }
      }
      if (isExact(value, ['state', 'asOf']) && value.state === 'empty' && value.asOf === input.asOf) return { state: 'empty', asOf: input.asOf }
      if (isExact(value, ['state', 'failureCode']) && value.state === 'unavailable' && value.failureCode === fundingRateHistoryPolicy.unavailableFailureCode) return unavailable()
      return unavailable()
    } catch { return unavailable() }
  }
}

/** 两个资产成对、样本数等于点数；任何一处不合就整段丢弃，让卡片退回不带分位的形状。 */
function dayCloses(value: unknown): FundingRateDayCloses | undefined {
  if (!isExact(value, ['btc', 'eth'])) return undefined
  const record = value as Record<string, unknown>
  const btc = record.btc
  const eth = record.eth
  return isUtcDayCloseSeries(btc) && isUtcDayCloseSeries(eth) ? { btc, eth } : undefined
}

function rows(value: unknown): readonly { observedAt: string; ratePercent: number }[] | undefined {
  if (!Array.isArray(value) || value.length > fundingRateHistoryPolicy.maximumPointsPerAsset) return undefined
  let previous = ''
  return value.every((row) => isExact(row, ['observedAt', 'ratePercent']) && isCanonicalFundingRateHistoryTime(row.observedAt) && isFundingRateHistoryRate(row.ratePercent) && row.observedAt > previous && (previous = row.observedAt) === row.observedAt)
    ? value.map((row) => Object.freeze({ observedAt: row.observedAt as string, ratePercent: Object.is(row.ratePercent, -0) ? 0 : row.ratePercent as number })) : undefined
}

function isExact(value: unknown, keys: readonly string[]): value is Record<string, unknown> {
  try {
    if (!value || typeof value !== 'object' || Array.isArray(value) || Object.getPrototypeOf(value) !== Object.prototype || Object.getOwnPropertySymbols(value).length) return false
    const names = Object.getOwnPropertyNames(value)
    return names.length === keys.length && keys.every((key) => Object.prototype.propertyIsEnumerable.call(value, key))
  } catch { return false }
}

function unavailable(): Extract<FundingRateHistoryResult, { state: 'unavailable' }> { return { state: 'unavailable', failureCode: fundingRateHistoryPolicy.unavailableFailureCode } }
