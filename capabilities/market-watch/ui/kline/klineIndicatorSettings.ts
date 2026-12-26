import type { InputConfig } from 'lightweight-charts-indicators'

import type { KlineIndicatorId } from './klineModel'

export type KlineSettingFieldType = 'int' | 'float' | 'bool' | 'string' | 'source' | 'color' | 'timeframe' | 'session'

/** 一个指标参数项：类型与可调范围来自 lightweight-charts-indicators 的 inputConfig。 */
export type KlineSettingField = Readonly<{
  id: string
  type: KlineSettingFieldType
  title: string
  /** 自定义（常用预设）参数用文案键；指标库参数直接用库给的 title。 */
  titleKey?: string
  defval: unknown
  min?: number
  max?: number
  step?: number
  options?: readonly string[]
  group?: string
}>

export const KLINE_SOURCE_OPTIONS = Object.freeze([
  'open', 'high', 'low', 'close', 'hl2', 'hlc3', 'ohlc4', 'hlcc4', 'volume'
])

export type KlineFavoriteInputs = Readonly<Record<KlineIndicatorId, Readonly<Record<string, number>>>>
export type KlineFavoriteSettingField = Readonly<{
  id: string
  type: 'int' | 'float'
  titleKey: string
  defval: number
  min: number
  step: number
}>

/** 常用预设的默认参数（与改设置前固定写死的值一致）。 */
export const KLINE_FAVORITE_INPUT_DEFAULTS: KlineFavoriteInputs = Object.freeze({
  MA: Object.freeze({ fast: 5, slow: 10 }),
  EMA: Object.freeze({ fast: 12, slow: 26 }),
  BOLL: Object.freeze({ period: 20, mult: 2 }),
  MACD: Object.freeze({ fast: 12, slow: 26, signal: 9 }),
  RSI: Object.freeze({ period: 14 }),
  KDJ: Object.freeze({ period: 9, signal: 3 }),
  ATR: Object.freeze({ period: 14 })
})

export const KLINE_FAVORITE_SETTING_FIELDS = {
  MA: [
    { id: 'fast', type: 'int', titleKey: 'settingFast', defval: 5, min: 1, step: 1 },
    { id: 'slow', type: 'int', titleKey: 'settingSlow', defval: 10, min: 1, step: 1 }
  ],
  EMA: [
    { id: 'fast', type: 'int', titleKey: 'settingFast', defval: 12, min: 1, step: 1 },
    { id: 'slow', type: 'int', titleKey: 'settingSlow', defval: 26, min: 1, step: 1 }
  ],
  BOLL: [
    { id: 'period', type: 'int', titleKey: 'settingPeriod', defval: 20, min: 1, step: 1 },
    { id: 'mult', type: 'float', titleKey: 'settingMultiplier', defval: 2, min: 0.1, step: 0.1 }
  ],
  MACD: [
    { id: 'fast', type: 'int', titleKey: 'settingFast', defval: 12, min: 1, step: 1 },
    { id: 'slow', type: 'int', titleKey: 'settingSlow', defval: 26, min: 1, step: 1 },
    { id: 'signal', type: 'int', titleKey: 'settingSignal', defval: 9, min: 1, step: 1 }
  ],
  RSI: [
    { id: 'period', type: 'int', titleKey: 'settingPeriod', defval: 14, min: 1, step: 1 }
  ],
  KDJ: [
    { id: 'period', type: 'int', titleKey: 'settingPeriod', defval: 9, min: 1, step: 1 },
    { id: 'signal', type: 'int', titleKey: 'settingSignal', defval: 3, min: 1, step: 1 }
  ],
  ATR: [
    { id: 'period', type: 'int', titleKey: 'settingPeriod', defval: 14, min: 1, step: 1 }
  ]
} as const satisfies Readonly<Record<KlineIndicatorId, readonly KlineFavoriteSettingField[]>>

const FIELD_TYPES: readonly KlineSettingFieldType[] = Object.freeze([
  'int', 'float', 'bool', 'string', 'source', 'color', 'timeframe', 'session'
])

export function librarySettingFields(inputConfig: readonly InputConfig[] | undefined): readonly KlineSettingField[] {
  return (inputConfig ?? []).flatMap(input => {
    if (!FIELD_TYPES.includes(input.type as KlineSettingFieldType)) return []
    return [{
      id: input.id,
      type: input.type as KlineSettingFieldType,
      title: input.title ?? '',
      defval: input.defval,
      ...(input.min === undefined ? {} : { min: input.min }),
      ...(input.max === undefined ? {} : { max: input.max }),
      ...(input.step === undefined ? {} : { step: input.step }),
      ...(input.options === undefined ? {} : { options: input.options.map(option => String(option)) }),
      ...(input.group === undefined ? {} : { group: input.group })
    }]
  })
}

/** 常用预设的有效参数：默认值打底，用户改过的值覆盖。 */
export function effectiveFavoriteInputs(
  id: KlineIndicatorId,
  overrides: Readonly<Record<string, number>> | undefined
): Readonly<Record<string, number>> {
  return { ...KLINE_FAVORITE_INPUT_DEFAULTS[id], ...(overrides ?? {}) }
}

/** 指标库指标的有效参数：库默认值打底，用户改过的值覆盖。 */
export function effectiveLibraryInputs(
  defaults: Readonly<Record<string, unknown>>,
  overrides: Readonly<Record<string, unknown>> | undefined
): Readonly<Record<string, unknown>> {
  return { ...defaults, ...(overrides ?? {}) }
}

/** 表单值落成参数值；数字项空串/非数字返回 null（不写进覆盖表，以免把指标算崩）。 */
export function coerceSettingValue(field: Pick<KlineSettingField, 'type'>, raw: string | boolean | number): unknown {
  if (field.type === 'bool') return Boolean(raw)
  if (field.type === 'int' || field.type === 'float') {
    if (typeof raw === 'boolean' || String(raw).trim() === '') return null
    const value = Number(raw)
    if (!Number.isFinite(value)) return null
    return field.type === 'int' ? Math.trunc(value) : value
  }
  return String(raw)
}

/** 数字参数至少 1；其它非法值回落到默认值，保证指标计算不会因为空值崩掉。 */
export function positivePeriod(value: unknown, fallback: number): number {
  const parsed = Number(value)
  return Number.isFinite(parsed) && parsed >= 1 ? Math.trunc(parsed) : fallback
}

export function positiveFactor(value: unknown, fallback: number): number {
  const parsed = Number(value)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback
}
