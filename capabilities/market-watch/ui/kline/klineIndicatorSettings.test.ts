import { describe, expect, it } from 'vitest'

import { KLINE_LIBRARY_INDICATORS } from './klineLibraryIndicatorCatalog'
import {
  KLINE_FAVORITE_CONFIG_DEFAULTS,
  KLINE_FAVORITE_LINE_DEFAULT_COLORS,
  KLINE_FAVORITE_LINES_IDS,
  KLINE_FAVORITE_MAX_LINES,
  coerceSettingValue,
  effectiveLibraryInputs,
  librarySettingFields,
  nextFavoriteLinePeriod,
  positiveFactor,
  positivePeriod
} from './klineIndicatorSettings'

describe('单个指标设置项', () => {
  it('指标库目录带 inputConfig，能按参数类型转成设置字段', () => {
    const sma = KLINE_LIBRARY_INDICATORS.find(entry => entry.id === 'sma')
    expect(sma?.inputConfig.map(input => input.id)).toContain('len')
    const fields = librarySettingFields(sma?.inputConfig)
    expect(fields.find(field => field.id === 'len')).toMatchObject({ type: 'int', title: 'Length', defval: 9, min: 1 })
    expect(fields.find(field => field.id === 'src')).toMatchObject({ type: 'source', defval: 'close' })
    expect(fields.find(field => field.id === 'maType')?.options).toContain('SMA')
    expect(fields.find(field => field.id === 'maType')?.group).toBe('Smoothing')
    expect(fields.find(field => field.id === 'maLength')).toMatchObject({ type: 'int', defval: 14 })
  })

  it('指标库里所有指标的参数类型都在可渲染范围内；无参数的 8 个是空字段', () => {
    const supported = new Set(['int', 'float', 'bool', 'string', 'source', 'color', 'timeframe', 'session'])
    for (const entry of KLINE_LIBRARY_INDICATORS) {
      for (const input of entry.inputConfig ?? []) expect(supported.has(input.type), `${entry.id}.${input.id}`).toBe(true)
    }
    const empty = KLINE_LIBRARY_INDICATORS.filter(entry => librarySettingFields(entry.inputConfig).length === 0)
    expect(empty).toHaveLength(8)
  })

  it('常用预设每个都有默认配置；MA/EMA/RSI/ATR 是可增删线的多线指标', () => {
    expect(KLINE_FAVORITE_CONFIG_DEFAULTS.MA).toEqual({ kind: 'lines', source: 'close', lines: [{ period: 5 }, { period: 10 }] })
    expect(KLINE_FAVORITE_CONFIG_DEFAULTS.BOLL).toMatchObject({ kind: 'boll', period: 20, mult: 2 })
    expect(KLINE_FAVORITE_CONFIG_DEFAULTS.MACD).toMatchObject({ kind: 'macd', fast: 12, slow: 26, signal: 9 })
    expect(KLINE_FAVORITE_CONFIG_DEFAULTS.KDJ).toMatchObject({ kind: 'kdj', period: 9, signal: 3 })
    for (const id of ['MA', 'EMA', 'RSI', 'ATR'] as const) {
      expect(KLINE_FAVORITE_LINES_IDS.has(id)).toBe(true)
      expect(KLINE_FAVORITE_LINE_DEFAULT_COLORS[id]?.length).toBe(KLINE_FAVORITE_MAX_LINES)
    }
    expect(nextFavoriteLinePeriod('MA', [{ period: 5 }, { period: 10 }])).toBe(20)
    expect(nextFavoriteLinePeriod('EMA', [{ period: 12 }, { period: 26 }])).toBe(50)
  })

  it('指标库的覆盖值叠加在默认值上', () => {
    expect(effectiveLibraryInputs({ length: 14, src: 'close' }, { length: 7 })).toEqual({ length: 7, src: 'close' })
  })

  it('表单输入落参数值：数字、整数、布尔、空串/非法数字不落', () => {
    expect(coerceSettingValue({ type: 'int' }, '7')).toBe(7)
    expect(coerceSettingValue({ type: 'int' }, '7.9')).toBe(7)
    expect(coerceSettingValue({ type: 'float' }, '2.5')).toBe(2.5)
    expect(coerceSettingValue({ type: 'float' }, '')).toBeNull()
    expect(coerceSettingValue({ type: 'int' }, 'abc')).toBeNull()
    expect(coerceSettingValue({ type: 'bool' }, false)).toBe(false)
    expect(coerceSettingValue({ type: 'string' }, 'EMA')).toBe('EMA')
    expect(coerceSettingValue({ type: 'color' }, '#112233')).toBe('#112233')
  })

  it('非法周期/倍数回落到默认值，不会把指标算崩', () => {
    expect(positivePeriod(0, 5)).toBe(5)
    expect(positivePeriod(-3, 5)).toBe(5)
    expect(positivePeriod('abc', 5)).toBe(5)
    expect(positivePeriod(7.9, 5)).toBe(7)
    expect(positiveFactor(0, 2)).toBe(2)
    expect(positiveFactor(2.5, 2)).toBe(2.5)
  })
})
