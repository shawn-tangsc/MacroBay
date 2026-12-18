/**
 * 卡片**呈现层**的常量与格式化：金额/百分比的档位、口令化，以及 DTO 取值用的两道形状校验。
 *
 * 单独一份是因为 `capitalConditionsModel.ts` 已贴 500 行硬线：投影、状态与「怎么显示一个数」是两件事，
 * 前者知道自己读的是什么，后者只管把一个数写成卡片上的字。实现仍只有这一份——模型与用例都从这里取。
 */
export const dashboardCapitalConditionsPresentationPolicy = {
  usd: {
    maximumFractionDigits: 1,
    compactUnits: [
      { suffix: 'B', threshold: 1_000_000_000 },
      { suffix: 'M', threshold: 1_000_000 },
      { suffix: 'K', threshold: 1_000 }
    ]
  },
  percent: { fractionDigits: 2, includePositiveSign: true },
  etfState: 'unavailable',
  flowChart: {
    defaultVisibleRows: 7,
    maximumMagnitudePercent: 100,
    minimumVisibleMagnitudePercent: 2,
    series: ['funds', 'btc', 'eth'],
    directions: { inflow: 'inflow', outflow: 'outflow', zero: 'zero' }
  }
} as const


/** 合法的显示数值：有限、且不超出紧凑单位能表达的位数。 */
export function isDisplayNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= 999_999_999_999_999
}

/** 同一套金额格式化：卡片、表格与用例共用，别在别处再写一遍。缺席（窗口不足）就返回 `undefined`。 */
export function formatUsd(value: number | undefined, signed: boolean): string | undefined {
  if (!isDisplayNumber(value)) return undefined
  const normalized = Object.is(value, -0) ? 0 : value
  const absolute = Math.abs(normalized)
  const unit = dashboardCapitalConditionsPresentationPolicy.usd.compactUnits.find((candidate) => absolute >= candidate.threshold)
  const number = new Intl.NumberFormat('en-US', { maximumFractionDigits: dashboardCapitalConditionsPresentationPolicy.usd.maximumFractionDigits, useGrouping: false }).format(absolute / (unit?.threshold ?? 1))
  return `${signed && normalized > 0 ? '+' : normalized < 0 ? '-' : ''}$${number}${unit?.suffix ?? ''}`
}

/**
 * 倍数（`4.3×`）：规则说「相对自身常态的几倍」，读的人不该看到 4.3333333。
 *
 * 符号 `×` 不是文案：它跟 `%` 一样是数字的单位，不进文案表。
 */
export function formatMultiple(value: number | undefined): string | undefined {
  if (!isDisplayNumber(value)) return undefined
  const normalized = Math.abs(Object.is(value, -0) ? 0 : value)
  const number = new Intl.NumberFormat('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 1, useGrouping: false }).format(normalized)
  return `${number}×`
}

export function formatPercent(value: number | undefined): string | undefined {
  if (!isDisplayNumber(value)) return undefined
  const normalized = Object.is(value, -0) ? 0 : value
  const number = new Intl.NumberFormat('en-US', { minimumFractionDigits: dashboardCapitalConditionsPresentationPolicy.percent.fractionDigits, maximumFractionDigits: dashboardCapitalConditionsPresentationPolicy.percent.fractionDigits, useGrouping: false }).format(Math.abs(normalized))
  return `${normalized > 0 ? '+' : normalized < 0 ? '-' : ''}${number}%`
}

/** 键集必须落在这张允许表里（可以少、不能多）：少的是窗口不足，多的是另一版契约。 */
export function isRecordWithAllowedKeys(value: unknown, allowed: ReadonlySet<string>): value is Record<string, any> {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.getPrototypeOf(value) !== Object.prototype || Object.getOwnPropertySymbols(value).length > 0) return false
  const names = Object.getOwnPropertyNames(value)
  return names.length > 0 && names.every((name) => allowed.has(name)) &&
    ['observedAt', 'verifiedAt', 'currentUsd'].every((name) => Object.getOwnPropertyDescriptor(value, name)?.enumerable === true)
}

export function isExactRecord(value: unknown, fields: readonly string[]): value is Record<string, any> {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.getPrototypeOf(value) !== Object.prototype || Object.getOwnPropertySymbols(value).length > 0) return false
  const names = Object.getOwnPropertyNames(value)
  return names.length === fields.length && fields.every((field) => {
    const descriptor = Object.getOwnPropertyDescriptor(value, field)
    return descriptor?.enumerable === true && 'value' in descriptor
  })
}
