import { describe, expect, it } from 'vitest'

import { formatRate } from '@capabilities/derivatives/ui'

/**
 * 图表里的费率读数（用户 2026-12-26）：固定 5 位小数，四舍五入到第 5 位；
 * 浮点尾巴（0.005297000000000001）不再带出超过 5 位的小数。
 */
describe('图表费率读数固定 5 位小数', () => {
  it('0.01 → +0.01000%；0.005297000000000001 → +0.00530%；四舍五入成 0 不带负号', () => {
    expect(formatRate(0.01)).toBe('+0.01000%')
    expect(formatRate(0.00956)).toBe('+0.00956%')
    expect(formatRate(0.000178)).toBe('+0.00018%')
    expect(formatRate(0.001982)).toBe('+0.00198%')
    expect(formatRate(0.005297000000000001)).toBe('+0.00530%')
    expect(formatRate(-0.000422)).toBe('-0.00042%')
    expect(formatRate(-0.000001)).toBe('0.00000%')
    expect(formatRate(0)).toBe('0.00000%')
  })

  it('任何格式化结果的小数位恰为 5（不出现 6 位或 12 位浮点尾巴）', () => {
    const samples = [0, 0.01, 0.00956, 0.000178, -0.000422, 0.001982, 0.005297000000000001, 1.2659, 0.6974, 123.4]
    for (const value of samples) {
      const text = formatRate(value)
      expect(text, String(value)).toMatch(/^([+\-]?)?\d+\.\d{5}%$/u)
    }
  })
})
