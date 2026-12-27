import { describe, expect, it } from 'vitest'

import {
  formatBp,
  formatFundingRate,
  formatUsdCompact,
  formatUsdFlow,
  formatUsdSigned,
  formatVolPoints
} from './roosterReadModelFormat'

describe('酉鸡读模型数字格式', () => {
  it('中英文统一 $ + K/M/B/T，最多 2 位小数去尾零，负数用 −', () => {
    for (const language of ['zh-CN', 'en-US'] as const) {
      expect(formatUsdCompact(281_700_000, language)).toBe('$281.7M')
      expect(formatUsdCompact(36_400_000, language)).toBe('$36.4M')
      expect(formatUsdCompact(278_813_189_288, language)).toBe('$278.81B')
      expect(formatUsdCompact(5_762_385_867, language)).toBe('$5.76B')
      expect(formatUsdCompact(48_537_811.04, language)).toBe('$48.54M')
      expect(formatUsdCompact(17_364_230.92, language)).toBe('$17.36M')
      expect(formatUsdCompact(561_850_309, language)).toBe('$561.85M')
      expect(formatUsdCompact(8_120, language)).toBe('$8.12K')
      expect(formatUsdCompact(1_200_000_000_000, language)).toBe('$1.2T')
      expect(formatUsdCompact(-281_700_000, language)).toBe('−$281.7M')
      expect(formatUsdSigned(561_850_309, language)).toBe('+$561.85M')
      expect(formatUsdSigned(-561_850_309, language)).toBe('−$561.85M')
    }
    expect(formatUsdFlow(281_700_000, 'zh-CN')).toBe('净流入 $281.7M')
    expect(formatUsdFlow(-281_700_000, 'zh-CN')).toBe('净流出 $281.7M')
    expect(formatUsdFlow(281_700_000, 'en-US')).toBe('Net inflow $281.7M')
    expect(formatUsdFlow(-281_700_000, 'en-US')).toBe('Net outflow $281.7M')
    expect(formatUsdFlow(0, 'zh-CN')).toBe('净流持平')
  })

  it('资金费率最多 4 位小数、正值不加号、极小值不四舍五入成 0；bp 与波动点不重复单位', () => {
    expect(formatFundingRate(0.0019, 'zh-CN')).toBe('0.0019%')
    expect(formatFundingRate(0.001894, 'zh-CN')).toBe('0.0019%')
    expect(formatFundingRate(-0.0031, 'zh-CN')).toBe('−0.0031%')
    expect(formatFundingRate(0.00002, 'zh-CN')).toBe('<0.0001%')
    expect(formatBp(18, 'zh-CN')).toBe('18bp')
    expect(formatBp(9, 'en-US', true)).toBe('+9bp')
    expect(formatVolPoints(-8.5, 'zh-CN')).toBe('−8.5 波动点')
    expect(formatVolPoints(-8.5, 'en-US')).toBe('−8.5 vol points')
  })
})
