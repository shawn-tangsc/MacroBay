/**
 * 公共只读「截至」语义：可见性判据、时间窗归一化与上限裁剪。
 *
 * 跨能力共用同一份「截至这一刻取哪条」规则，定义只在这里有一处。ISO 时刻比较/有效性/可见性
 * 判据的唯一实现在平台 `platform/ai/analysis-run/contracts/isoTimeOrder.ts`，这里只转出并复用；
 * caveat 词表属于各能力读口自己的契约，本文件不内置任何能力词表，由调用方注入。
 */
import { compareIsoTime, isValidIsoTime } from '@platform/ai/analysis-run/contracts/isoTimeOrder'

export { compareIsoTime, isVisibleAsOf, isValidIsoTime } from '@platform/ai/analysis-run/contracts/isoTimeOrder'

/** 时间窗归一化只需要这几个字段；带其它字段的读口输入（限条数、筛选等）结构兼容，可直接传入。 */
export type TimeBoundQueryInput = {
  asOf: string
  from?: string
  to?: string
  lookbackWindowMs?: number
}

/** 读口契约里的两个时间窗 caveat 码：由调用方注入，shared-contracts 不内置能力词表。 */
export type TimeWindowCaveatCodes<TCaveat extends string = string> = {
  invalidVisibleTimestamp: TCaveat
  explicitWindowOverrodeLookback: TCaveat
}

export type NormalizedTimeWindow<TCaveat extends string = string> = {
  asOf: string
  from?: string
  to: string
  lookbackWindowMs?: number
  caveats: TCaveat[]
}

export function normalizeMaxItems(
  maxItems: unknown,
  defaultValue = 20,
  maxValue = 100
): { value: number; truncated: boolean } {
  if (typeof maxItems !== 'number' || !Number.isFinite(maxItems)) {
    return { value: defaultValue, truncated: false }
  }
  const rounded = Math.max(1, Math.floor(maxItems))
  if (rounded > maxValue) {
    return { value: maxValue, truncated: true }
  }
  return { value: rounded, truncated: false }
}

export function normalizeTimeWindow<TCaveat extends string>(
  input: TimeBoundQueryInput,
  caveatCodes: TimeWindowCaveatCodes<TCaveat>
): NormalizedTimeWindow<TCaveat> {
  const caveats: TCaveat[] = []
  const asOf = input.asOf.trim()
  const explicitFrom = input.from?.trim()
  const explicitTo = input.to?.trim()

  if (!isValidIsoTime(asOf)) {
    caveats.push(caveatCodes.invalidVisibleTimestamp)
  }

  if (explicitFrom && !isValidIsoTime(explicitFrom)) {
    caveats.push(caveatCodes.invalidVisibleTimestamp)
  }

  if (explicitTo && !isValidIsoTime(explicitTo)) {
    caveats.push(caveatCodes.invalidVisibleTimestamp)
  }

  const to = explicitTo && isValidIsoTime(explicitTo) && compareIsoTime(explicitTo, asOf) <= 0 ? explicitTo : asOf

  if (explicitTo && isValidIsoTime(explicitTo) && compareIsoTime(explicitTo, asOf) > 0) {
    caveats.push(caveatCodes.invalidVisibleTimestamp)
  }

  let from = explicitFrom && isValidIsoTime(explicitFrom) ? explicitFrom : undefined
  if (from && compareIsoTime(from, to) > 0) {
    from = to
  }

  if (from && input.lookbackWindowMs !== undefined) {
    caveats.push(caveatCodes.explicitWindowOverrodeLookback)
  } else if (!from && typeof input.lookbackWindowMs === 'number' && input.lookbackWindowMs > 0) {
    const fromMs = Date.parse(to) - input.lookbackWindowMs
    if (Number.isFinite(fromMs)) {
      from = new Date(fromMs).toISOString()
    }
  }

  return {
    asOf,
    from,
    to,
    lookbackWindowMs: input.lookbackWindowMs,
    caveats
  }
}

export function isWithinEventTimeWindow(
  eventTime: string | undefined,
  window: Pick<NormalizedTimeWindow<string>, 'from' | 'to'>
): boolean {
  if (!eventTime?.trim()) return true
  if (!isValidIsoTime(eventTime) || !isValidIsoTime(window.to)) return false
  if (window.from && isValidIsoTime(window.from) && compareIsoTime(eventTime, window.from) < 0) return false
  if (compareIsoTime(eventTime, window.to) > 0) return false
  return true
}

export const VISIBLE_AT = {
  item: (record: { detectedAt: string }) => record.detectedAt,
  revision: (record: { detectedAt: string }) => record.detectedAt,
  impact: (record: { createdAt: string }) => record.createdAt,
  sentimentSignal: (record: { createdAt: string }) => record.createdAt,
  sentimentAggregate: (record: { updatedAt: string }) => record.updatedAt,
  sourceHealth: (record: { updatedAt?: string; lastSuccessAt?: string; lastFailureAt?: string }) =>
    record.updatedAt ?? record.lastSuccessAt ?? record.lastFailureAt ?? '',
  rawRecord: (record: { detectedAt: string }) => record.detectedAt
} as const
