import type { ProductIpcRegistrar } from '@platform/desktop/ipc/productIpcRegistry'
import { isUtcDayCloseSeries } from '@platform/time/utcDayCloseSeries'

import {
  fundingRateHistoryPolicy,
  isCanonicalFundingRateHistoryTime,
  isFundingRateHistoryRate,
  type FundingRateDayCloses,
  type FundingRateHistoryQueryInput,
  type FundingRateHistoryResult
} from '../contracts/fundingRateHistoryContracts'
import {
  isCanonicalOpenInterestTime,
  isOpenInterestHistoryResult,
  isOpenInterestWindow,
  openInterestUnavailable,
  type OpenInterestWindow
} from '../contracts/openInterestHistory'
import type { FundingDomainQueryService } from '../contracts/fundingDomainQueryService'
import { DERIVATIVES_PUBLIC_QUERY_METHODS } from '../contracts/publicQueryMethods'

/**
 * 资金费率历史 / 永续持仓历史的 IPC（§4.1.19 ④：handler 归本能力；productId 由装配传入，
 * 包内不写产品 id）。
 *
 * 形状判据从产品 `ipc/registerIntelligencePublicQueryIpc.ts` 原样迁来：入参按精确键校验，
 * 结果过契约校验与 DTO 预算，任何抛错或畸形回包都回显式 unavailable，绝不把畸形数据透给渲染层。
 * 读口延迟取（每次请求都走当前绑定），所以 `configureDerivativesReadPorts` 先于/后于 IPC 注册都成立。
 */
export function registerFundingRateHistoryQueryIpc(
  productId: string,
  register: ProductIpcRegistrar,
  funding: () => FundingDomainQueryService | undefined
): void {
  register(productId, DERIVATIVES_PUBLIC_QUERY_METHODS.queryFundingRateHistory, async (payload) => {
    try {
      const input = asFundingRateHistoryInput(payload)
      if (!input) return fundingRateHistoryUnavailable()
      const service = funding()
      if (service === undefined) return fundingRateHistoryUnavailable()
      return fundingRateHistoryResult(await service.queryFundingRateHistory(input), input)
    } catch { return fundingRateHistoryUnavailable() }
  })
}

export function registerOpenInterestHistoryQueryIpc(
  productId: string,
  register: ProductIpcRegistrar,
  funding: () => FundingDomainQueryService | undefined
): void {
  register(productId, DERIVATIVES_PUBLIC_QUERY_METHODS.queryOpenInterestHistory, async (payload) => {
    try {
      const input = asOpenInterestHistoryInput(payload)
      if (!input) return openInterestUnavailable()
      const service = funding()
      if (service === undefined) return openInterestUnavailable()
      const value = await service.queryOpenInterestHistory(input)
      return isOpenInterestHistoryResult(value, input.asOf, input.window) ? value : openInterestUnavailable()
    } catch { return openInterestUnavailable() }
  })
}

function asOpenInterestHistoryInput(value: unknown): { asOf: string; window: OpenInterestWindow; includeDailyCloses?: boolean } | undefined {
  if (isExactDataRecord(value, ['asOf', 'window'])) {
    return isCanonicalOpenInterestTime(value.asOf) && isOpenInterestWindow(value.window)
      ? { asOf: value.asOf, window: value.window }
      : undefined
  }
  if (!isExactDataRecord(value, ['asOf', 'window', 'includeDailyCloses'])) return undefined
  if (!isCanonicalOpenInterestTime(value.asOf) || !isOpenInterestWindow(value.window)) return undefined
  if (typeof value.includeDailyCloses !== 'boolean') return undefined
  return { asOf: value.asOf, window: value.window, includeDailyCloses: value.includeDailyCloses }
}

function asFundingRateHistoryInput(value: unknown): FundingRateHistoryQueryInput | undefined {
  if (isExactDataRecord(value, ['asOf'])) {
    return isCanonicalFundingRateHistoryTime(value.asOf) ? { asOf: value.asOf } : undefined
  }
  if (!isExactDataRecord(value, ['asOf', 'includeDailyCloses'])) return undefined
  if (!isCanonicalFundingRateHistoryTime(value.asOf) || typeof value.includeDailyCloses !== 'boolean') return undefined
  return { asOf: value.asOf, includeDailyCloses: value.includeDailyCloses }
}

function fundingRateHistoryResult(value: unknown, input: FundingRateHistoryQueryInput): FundingRateHistoryResult {
  if (isExactDataRecord(value, ['state', 'asOf']) && value.state === 'empty' && value.asOf === input.asOf) {
    return { state: 'empty', asOf: input.asOf }
  }
  if (isExactDataRecord(value, ['state', 'failureCode']) && value.state === 'unavailable'
    && value.failureCode === fundingRateHistoryPolicy.unavailableFailureCode) return fundingRateHistoryUnavailable()
  // 带不带日收盘是两个合法形状，各查各的：多出来的一段必须自己过校验，缺的那一段不用补。
  const withDayCloses = isExactDataRecord(value, ['state', 'asOf', 'btc', 'eth', 'dailyCloses'])
  const plain = isExactDataRecord(value, ['state', 'asOf', 'btc', 'eth'])
  if ((!plain && !withDayCloses) || (value as Record<string, unknown>).state !== 'available'
    || (value as Record<string, unknown>).asOf !== input.asOf) return fundingRateHistoryUnavailable()
  const record = value as Record<string, unknown>
  const btc = fundingHistoryRows(record.btc, input.asOf)
  const eth = fundingHistoryRows(record.eth, input.asOf)
  if (!btc || !eth) return fundingRateHistoryUnavailable()
  const dayCloses = withDayCloses ? fundingDayCloses(record.dailyCloses) : undefined
  if (withDayCloses && !dayCloses) return fundingRateHistoryUnavailable()
  const result = { state: 'available' as const, asOf: input.asOf, btc, eth, ...(dayCloses ? { dailyCloses: dayCloses } : {}) }
  try {
    return new TextEncoder().encode(JSON.stringify(result)).byteLength <= fundingRateHistoryPolicy.maximumDtoBytes
      ? result
      : fundingRateHistoryUnavailable()
  } catch { return fundingRateHistoryUnavailable() }
}

/** 两个资产成对、样本数等于点数：一份缺了或补齐了的分位序列不许过 IPC。 */
function fundingDayCloses(value: unknown): FundingRateDayCloses | undefined {
  if (!isExactDataRecord(value, ['btc', 'eth'])) return undefined
  const btc = (value as Record<string, unknown>).btc
  const eth = (value as Record<string, unknown>).eth
  return isUtcDayCloseSeries(btc) && isUtcDayCloseSeries(eth) ? { btc, eth } : undefined
}

function fundingHistoryRows(value: unknown, asOf: string): readonly { observedAt: string; ratePercent: number }[] | undefined {
  if (!Array.isArray(value) || value.length > fundingRateHistoryPolicy.maximumPointsPerAsset) return undefined
  let previous = ''
  return value.every((row) => isExactDataRecord(row, ['observedAt', 'ratePercent'])
    && isCanonicalFundingRateHistoryTime(row.observedAt) && row.observedAt <= asOf && row.observedAt > previous
    && isFundingRateHistoryRate(row.ratePercent) && (previous = row.observedAt) === row.observedAt)
    ? value.map((row) => ({ observedAt: row.observedAt as string, ratePercent: row.ratePercent as number }))
    : undefined
}

/** 精确键 + 普通对象 + 可枚举数据属性；与产品读口同一判据（getter/符号键/原型链一律不过）。 */
function isExactDataRecord(value: unknown, fields: readonly string[]): value is Record<string, unknown> {
  try {
    if (!value || typeof value !== 'object' || Array.isArray(value)
      || Object.getPrototypeOf(value) !== Object.prototype || Object.getOwnPropertySymbols(value).length > 0) return false
    const names = Object.getOwnPropertyNames(value)
    return names.length === fields.length && fields.every((field) => {
      const descriptor = Object.getOwnPropertyDescriptor(value, field)
      return descriptor?.enumerable === true && 'value' in descriptor
    })
  } catch {
    return false
  }
}

function fundingRateHistoryUnavailable(): Extract<FundingRateHistoryResult, { state: 'unavailable' }> {
  return { state: 'unavailable', failureCode: fundingRateHistoryPolicy.unavailableFailureCode }
}
