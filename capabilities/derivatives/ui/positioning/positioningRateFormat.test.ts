import { describe, expect, it } from 'vitest'

import { formatRate } from '@capabilities/derivatives/ui'

/**
 * 详情页/看板图表里的费率读数（用户 2026-12-25 08:02）：至少 5 位小数、源值更精细时保留不截断；
 * 0.01 与 0.00956 不能再显示成同一个数。
 */
describe('图表费率读数至少 5 位小数', () => {
  it('0.01 → +0.01000%；0.00956 / 0.000178 保留源精度', () => {
    expect(formatRate(0.01)).toBe('+0.01000%')
    expect(formatRate(0.00956)).toBe('+0.00956%')
    expect(formatRate(0.000178)).toBe('+0.000178%')
    expect(formatRate(-0.000422)).toBe('-0.000422%')
    expect(formatRate(0)).toBe('0.00000%')
  })
})
