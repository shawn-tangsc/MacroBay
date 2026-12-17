import { describe, expect, it } from 'vitest'

import { formatTokenCount } from './usage'

describe('formatTokenCount：按 1000 进位', () => {
  it('千以下写整数，千、百万、十亿逐级进位，不把 1995.6k 留在 k', () => {
    expect(formatTokenCount(0)).toBe('0')
    expect(formatTokenCount(999)).toBe('999')
    expect(formatTokenCount(1000)).toBe('1.00k')
    expect(formatTokenCount(2500)).toBe('2.50k')
    expect(formatTokenCount(1995600)).toBe('2.00M')
    expect(formatTokenCount(1500000000)).toBe('1.50B')
  })

  it('四舍五入顶到 1000.00 时也进一级单位', () => {
    expect(formatTokenCount(999999)).toBe('1.00M')
    expect(formatTokenCount(999999000)).toBe('1.00B')
  })

  it('非法或负数不印数字', () => {
    expect(formatTokenCount(Number.NaN)).toBe('')
    expect(formatTokenCount(-1)).toBe('')
  })
})
