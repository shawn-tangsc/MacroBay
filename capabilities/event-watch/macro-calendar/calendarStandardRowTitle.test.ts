import { describe, expect, it } from 'vitest'

import { resolveStandardRowTitle } from '@capabilities/event-watch'

/**
 * 码 → 名字的那条链（用户 2026-12-06：播报里出现「未命名指标 · 中国」）。
 *
 * 根因不是「没登记」，而是取名只查了**手写的 189 个美国码**那张表；按国家建的
 * `marketCalendarCountryCodeTable.json`（真库 616 条，含 CN/JP/SG/GB/DE）在播报这条路上没被查。
 * 于是码本身被当成名字，播报侧再把它挡成空壳词。
 *
 * 反向：把 `nameForMetricKey` 这一步去掉 → 下面每一条都变 `undefined`，红。
 */
describe('标准行标题：按国家建的码表也要查', () => {
  const cases = [
    ['CN.FOREIGN_EXCHANGE_RESERVES_END_YEAR.NONE.AMOUNT', '外汇储备'],
    ['JP.COINCIDENT_INDEX.NONE.MOM', '同步指标'],
    ['SG.RETAIL_SALES.NONE.YOY', '零售销售'],
    ['GB.HALIFAX_HOUSE_PRICE.SA.YOY', 'Halifax'],
    ['JP.LEADING_METRIC.NONE.MOM', '领先指标']
  ] as const

  for (const [metricKey, expected] of cases) {
    it(`${metricKey} 取得出中文名（不是 undefined，也不是码本身）`, () => {
      const zh = resolveStandardRowTitle({ metricKey }, 'zh')
      expect(zh, `${metricKey} 没取到名字`).toBeDefined()
      expect(zh).not.toBe(metricKey)
      expect(zh).toContain(expected)
    })

    it(`${metricKey} 的英文名不许是中文原文`, () => {
      const en = resolveStandardRowTitle({ metricKey }, 'en')
      expect(en).toBeDefined()
      expect(en).not.toBe(metricKey)
      expect(/[\u4e00-\u9fff]/u.test(en!)).toBe(false)
    })
  }

  it('两张表都没有的码仍然返回 undefined（由适配器回退源原文名，不猜）', () => {
    expect(resolveStandardRowTitle({ metricKey: 'ZZ.NOT_A_REAL_CODE.NONE.LEVEL' }, 'zh')).toBeUndefined()
  })
})