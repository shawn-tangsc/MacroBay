import { describe, expect, it } from 'vitest'

import { KLINE_LIBRARY_INDICATORS } from './klineLibraryIndicatorCatalog'
import {
  KLINE_FAVORITE_INPUT_DEFAULTS,
  KLINE_FAVORITE_SETTING_FIELDS,
  coerceSettingValue,
  effectiveFavoriteInputs,
  effectiveLibraryInputs,
  librarySettingFields,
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

  it('常用预设每个都有设置字段，默认值与字段 defval 一致', () => {
    for (const [id, fields] of Object.entries(KLINE_FAVORITE_SETTING_FIELDS)) {
      expect(fields.length).toBeGreaterThan(0)
      for (const field of fields) {
        expect(KLINE_FAVORITE_INPUT_DEFAULTS[id as keyof typeof KLINE_FAVORITE_INPUT_DEFAULTS][field.id]).toBe(field.defval)
      }
    }
  })

  it('用户覆盖值叠加在默认值上，恢复默认就是空覆盖', () => {
    expect(effectiveFavoriteInputs('MA', { fast: 7 })).toEqual({ fast: 7, slow: 10 })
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
