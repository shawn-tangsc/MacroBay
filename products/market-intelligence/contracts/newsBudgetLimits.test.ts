import { describe, expect, it } from 'vitest'

import { newsBudgetLimits } from './newsBudgetLimits'
import { budgetObservation, isBudgetObservationActive } from '../service/intelligence/analysis/analysisBudgetPolicy'

/**
 * 新闻批量的上限只有一处（2026-12-08 从 `analysisMeasureMode` 拆出来）。
 *
 * 那个文件里躺着一个**没有任何额度决定在读**的 `ANALYSIS_BUDGET_MODE`，与这三个数混住会让人以为
 * 「改额度模式就能改新闻批量」——两件事。拆开后这里只钉两件：数字是多少、以及它**不受**分析额度
 * 观察窗影响（观察窗管的是分析额度，不是新闻批大小）。
 */
describe('news budget limits', () => {
  it('carries the steady-state batch numbers, not the analysis quota window', () => {
    // 观察窗放开的是分析额度，不是新闻批大小——一轮评分打穿几百条会把账单和时长一起放大。
    expect(newsBudgetLimits()).toEqual({ scorePerRun: 20, enrichPerRun: 20, scanLimit: 500, memberKeys: 24 })
  })

  it('reads one frozen object, so every caller sees the same numbers', () => {
    // 证据形状校验与切批共用 `memberKeys`：两处各写一个数就会漂。
    expect(newsBudgetLimits()).toBe(newsBudgetLimits())
    expect(Object.isFrozen(newsBudgetLimits())).toBe(true)
  })

  it('does not follow the analysis quota observation window', () => {
    // 观察窗开着时新闻批量的数不该变；关掉也不该变——两者不是一个概念。
    expect(isBudgetObservationActive(budgetObservation.startsAtUtc)).toBe(true)
    expect(newsBudgetLimits().memberKeys).toBe(24)
  })
})
