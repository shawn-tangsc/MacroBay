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
] as const)

export type KlineFavoriteSource = typeof KLINE_SOURCE_OPTIONS[number]

export type KlineFavoriteLine = Readonly<{ period: number; color?: string }>

export type KlineFavoriteConfig =
  | Readonly<{ kind: 'lines'; lines: readonly KlineFavoriteLine[]; source?: KlineFavoriteSource }>
  | Readonly<{ kind: 'boll'; period: number; mult: number; colors: Readonly<Record<string, string>>; source?: KlineFavoriteSource }>
  | Readonly<{ kind: 'macd'; fast: number; slow: number; signal: number; colors: Readonly<Record<string, string>>; source?: KlineFavoriteSource }>
  | Readonly<{ kind: 'kdj'; period: number; signal: number; colors: Readonly<Record<string, string>> }>

export type KlineFavoriteConfigs = Readonly<Record<KlineIndicatorId, KlineFavoriteConfig>>

/** 常用预设的默认配置（周期与改设置前固定写死的值一致）。颜色缺省时用主题调色板。 */
export const KLINE_FAVORITE_CONFIG_DEFAULTS: KlineFavoriteConfigs = Object.freeze({
  MA: { kind: 'lines', source: 'close', lines: Object.freeze([{ period: 5 }, { period: 10 }]) },
  EMA: { kind: 'lines', source: 'close', lines: Object.freeze([{ period: 12 }, { period: 26 }]) },
  BOLL: { kind: 'boll', source: 'close', period: 20, mult: 2, colors: Object.freeze({}) },
  MACD: { kind: 'macd', source: 'close', fast: 12, slow: 26, signal: 9, colors: Object.freeze({}) },
  RSI: { kind: 'lines', source: 'close', lines: Object.freeze([{ period: 14 }]) },
  KDJ: { kind: 'kdj', period: 9, signal: 3, colors: Object.freeze({}) },
  ATR: { kind: 'lines', lines: Object.freeze([{ period: 14 }]) },
  MAVOL: { kind: 'lines', lines: Object.freeze([{ period: 5 }, { period: 10 }]) }
})

export const KLINE_FAVORITE_MAX_LINES = 6

/** 可以自由增删线的常用预设（按指标自身定义：MA/EMA 多均线、RSI/ATR 多周期）。 */
export const KLINE_FAVORITE_LINES_IDS: ReadonlySet<KlineIndicatorId> = new Set(['MA', 'EMA', 'RSI', 'ATR', 'MAVOL'])

/** 指标库计算支持数据源的常用预设（KDJ/ATR 不支持 src）。 */
export const KLINE_FAVORITE_SOURCE_IDS: ReadonlySet<KlineIndicatorId> = new Set(['MA', 'EMA', 'BOLL', 'MACD', 'RSI'])

export const KLINE_FAVORITE_LINE_DEFAULT_COLORS: Readonly<Record<KlineIndicatorId, readonly number[]>> = Object.freeze({
  MA: [1, 2, 3, 4, 5, 6],
  EMA: [3, 4, 1, 2, 5, 6],
  RSI: [3, 1, 2, 4, 5, 6],
  ATR: [4, 1, 2, 3, 5, 6],
  MAVOL: [1, 2, 3, 4, 5, 6],
  BOLL: [5, 6, 6, 6],
  MACD: [1, 1, 2],
  KDJ: [1, 2, 3]
})

export const KLINE_FAVORITE_FIXED_COLOR_SLOTS: Readonly<Record<string, readonly Readonly<{ id: string; titleKey: string }>[]>> = Object.freeze({
  BOLL: [
    { id: 'mid', titleKey: 'colorMid' },
    { id: 'upper', titleKey: 'colorUpper' },
    { id: 'lower', titleKey: 'colorLower' },
    { id: 'fill', titleKey: 'colorFill' }
  ],
  MACD: [
    { id: 'hist', titleKey: 'colorHist' },
    { id: 'dif', titleKey: 'colorDif' },
    { id: 'dea', titleKey: 'colorDea' }
  ],
  KDJ: [
    { id: 'k', titleKey: 'colorK' },
    { id: 'd', titleKey: 'colorD' },
    { id: 'j', titleKey: 'colorJ' }
  ]
})

/** 在可多线指标上追加一根线：周期取同指标已有周期的下一个常用档。 */
export function nextFavoriteLinePeriod(id: KlineIndicatorId, lines: readonly KlineFavoriteLine[]): number {
  const pools: Record<string, readonly number[]> = {
    MA: [5, 10, 20, 30, 60, 120],
    EMA: [12, 26, 50, 100, 200, 250],
    RSI: [14, 7, 21, 6, 28, 50],
    ATR: [14, 7, 21, 10, 28, 50],
    MAVOL: [5, 10, 20, 30, 60, 120]
  }
  const pool = pools[id] ?? [5, 10, 20, 30, 60, 120]
  const used = new Set(lines.map(line => line.period))
  return pool.find(period => !used.has(period)) ?? (lines[lines.length - 1]?.period ?? 5) + 5
}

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
