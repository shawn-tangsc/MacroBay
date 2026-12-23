import { describe, expect, it } from 'vitest'

import {
  formatAssetAmount,
  formatCount,
  formatMoney,
  formatMultiple,
  formatPercent,
  formatPrice,
  formatQuantity
} from './retrospectDisplayFormat'

describe('午马显示格式化（B2-19，单一共享 formatter）', () => {
  it('USDT 金额：≥0.01 固定两位；<0.01 四位有效数字；零 0.00；千分位与半入舍入', () => {
    expect(formatMoney('2596.58212941')).toBe('2,596.58')
    expect(formatMoney('1166.7590584')).toBe('1,166.76')
    expect(formatMoney('0.007514')).toBe('0.007514')
    expect(formatMoney('0.00000008')).toBe('0.00000008')
    expect(formatMoney('0')).toBe('0.00')
    expect(formatMoney('-0')).toBe('0.00')
    expect(formatMoney('999.995')).toBe('1,000.00')
    expect(formatMoney('-12.345')).toBe('-12.35')
    expect(formatMoney('-0.00000008')).toBe('-0.00000008')
  })

  it('加密数量：≥1 最多四位小数；<1 四位有效数字；极小值不丢、不写负零', () => {
    expect(formatQuantity('0.32572919')).toBe('0.3257')
    expect(formatQuantity('0.24542')).toBe('0.2454')
    expect(formatQuantity('1423.365104167')).toBe('1,423.3651')
    expect(formatQuantity('0.00000008')).toBe('0.00000008')
    expect(formatQuantity('0.012345')).toBe('0.01235')
    expect(formatQuantity('0')).toBe('0')
    expect(formatQuantity('-0')).toBe('0')
    expect(formatQuantity('1200.55555')).toBe('1,200.5556')
  })

  it('价格：≥1 最多两位小数；<1 六位有效数字', () => {
    expect(formatPrice('3104.72')).toBe('3,104.72')
    expect(formatPrice('3104.725')).toBe('3,104.73')
    expect(formatPrice('0.019214')).toBe('0.019214')
    expect(formatPrice('0.00000008')).toBe('0.00000008')
    expect(formatPrice('0.1234567')).toBe('0.123457')
    expect(formatPrice('0')).toBe('0')
  })

  it('百分比四位有效数字、倍数最多两位小数、张数千分位、资产金额按资产选规则', () => {
    expect(formatPercent('0.007514')).toBe('0.007514%')
    expect(formatPercent('12.34567')).toBe('12.35%')
    expect(formatPercent('0')).toBe('0%')
    expect(formatPercent('-3.5')).toBe('-3.5%')
    expect(formatMultiple('10')).toBe('10×')
    expect(formatMultiple('1.239')).toBe('1.24×')
    expect(formatMultiple('0')).toBe('0×')
    expect(formatCount('1200')).toBe('1,200')
    expect(formatCount('12.34567')).toBe('12.3457')
    expect(formatCount('-1200')).toBe('-1,200')
    expect(formatAssetAmount('2596.58212941', 'USDT')).toBe('2,596.58 USDT')
    expect(formatAssetAmount('0.012345', 'BNB')).toBe('0.01235 BNB')
    expect(formatAssetAmount('0.00000008', 'BTC')).toBe('0.00000008 BTC')
  })

  it('缺失/非法输入不伪装成 0：原样返回由调用方按「不可用+原因」处理', () => {
    expect(formatMoney('')).toBe('')
    expect(formatQuantity('not-a-number')).toBe('not-a-number')
  })
})
