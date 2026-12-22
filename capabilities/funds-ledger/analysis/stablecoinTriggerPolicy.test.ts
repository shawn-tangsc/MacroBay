import { describe, expect, it } from 'vitest'

import {
  decideStablecoinTriggers,
  stablecoinTriggerPolicy,
  type StablecoinTriggerInput
} from '@capabilities/funds-ledger'

/**
 * 稳定币什么时候叫醒一次分析（用户 2026-11-28 定稿，口径见
 * `docs-private/products/market-intelligence/11-ai-analysis-rules/04-capital.md` §3）。
 *
 * 每条用例都是一个**真的会发生**的处境，不是分支覆盖率：
 * 边界上的一分钱、百分比没到但金额到了、7 日相对缺席只能退兜底、翻转了但幅度不够。
 * 判错任何一条的代价都是「该叫的一次没叫」或「一天里白花一次模型调用」。
 *
 * 这里**不测**「同一规则同一 UTC 日只跑一次」：那是桶键
 * （`moduleId:ruleId:asset:day`）的职责，纯函数里再挂一层就是第二份口径。
 */
const TOTAL = 300_000_000_000

function read(overrides: Partial<StablecoinTriggerInput> = {}): StablecoinTriggerInput {
  // 默认值刻意「不触发」：单日 −0.07%，离两条线都很远。
  return { currentUsd: TOTAL, change1dUsd: -200_000_000, change1dPercent: -0.07, ...overrides }
}

describe('单日突变：下行 −0.5% 或 −10 亿美元', () => {
  it('正好 −0.5% 就触发（边界是 ≤，不是 <）', () => {
    const hits = decideStablecoinTriggers(read({ change1dPercent: -0.5, change1dUsd: -1_500_000_000 }))
    expect(hits).toHaveLength(1)
    expect(hits[0]).toMatchObject({
      ruleId: 'stablecoin-daily-jump',
      direction: 'outflow',
      severity: 'medium',
      matchedBy: 'percent'
    })
    expect(hits[0]!.readings).toMatchObject({ currentUsd: TOTAL, percent: -0.5 })
  })

  it('−0.49% 且 −9.9 亿：两条都没到，不触发', () => {
    expect(decideStablecoinTriggers(read({ change1dPercent: -0.49, change1dUsd: -990_000_000 }))).toHaveLength(0)
  })

  it('百分比没到、金额到 −10 亿：也触发，证据记「按金额」', () => {
    const hits = decideStablecoinTriggers(read({ change1dPercent: -0.4, change1dUsd: -1_000_000_000 }))
    expect(hits).toHaveLength(1)
    expect(hits[0]).toMatchObject({ ruleId: 'stablecoin-daily-jump', direction: 'outflow', matchedBy: 'absolute' })
  })
})

describe('单日突变：上行 +0.3% 或 +10 亿美元（与下行不对称）', () => {
  it('正好 +0.3% 就触发', () => {
    const hits = decideStablecoinTriggers(read({ change1dPercent: 0.3, change1dUsd: 900_000_000 }))
    expect(hits).toHaveLength(1)
    expect(hits[0]).toMatchObject({ ruleId: 'stablecoin-daily-jump', direction: 'inflow', matchedBy: 'percent' })
  })

  it('+0.29% 且 +9.9 亿：不触发', () => {
    expect(decideStablecoinTriggers(read({ change1dPercent: 0.29, change1dUsd: 990_000_000 }))).toHaveLength(0)
  })

  it('上行百分比没到、金额到 +10 亿：也触发，证据记「按金额」', () => {
    // +0.2% 单独不触发；金额到线才响——这就是上行不能用对称 0.5% 的那条实测落点：
    // 真要靠 0.5% 才算「突变」，资金扩张一年一次都抓不到。
    expect(decideStablecoinTriggers(read({ change1dPercent: 0.2, change1dUsd: 900_000_000 }))).toHaveLength(0)
    const hits = decideStablecoinTriggers(read({ change1dPercent: 0.2, change1dUsd: 1_000_000_000 }))
    expect(hits[0]).toMatchObject({ direction: 'inflow', matchedBy: 'absolute' })
  })
})

describe('7 日趋势：下行 −1.5% / 上行 +1.0%，金额只作兜底', () => {
  it('下行正好 −1.5% 触发', () => {
    const hits = decideStablecoinTriggers(read({ change7dPercent: -1.5, change7dUsd: -4_500_000_000 }))
    expect(hits).toHaveLength(1)
    expect(hits[0]).toMatchObject({ ruleId: 'stablecoin-flow-7d', direction: 'outflow', matchedBy: 'percent' })
  })

  it('上行正好 +1.0% 触发', () => {
    const hits = decideStablecoinTriggers(read({ change7dPercent: 1, change7dUsd: 3_000_000_000 }))
    expect(hits).toHaveLength(1)
    expect(hits[0]).toMatchObject({ ruleId: 'stablecoin-flow-7d', direction: 'inflow', matchedBy: 'percent' })
  })

  it('相对值缺席（窗口不足）、金额 −30 亿：走兜底触发', () => {
    const hits = decideStablecoinTriggers(read({ change7dPercent: undefined, change7dUsd: -3_000_000_000 }))
    expect(hits).toHaveLength(1)
    expect(hits[0]).toMatchObject({ ruleId: 'stablecoin-flow-7d', direction: 'outflow', matchedBy: 'absolute' })
  })

  it('相对值缺席、金额 −29.9 亿：兜底也不到，不触发', () => {
    expect(decideStablecoinTriggers(read({ change7dPercent: undefined, change7dUsd: -2_990_000_000 }))).toHaveLength(0)
  })

  it('相对值在场但没到（−1.0%）时，不看金额——兜底不是「或」', () => {
    // 这条钉住「或（兜底式）」与「或（并列）」的差别：并列的话 −40 亿 会把它叫醒。
    expect(decideStablecoinTriggers(read({ change7dPercent: -1, change7dUsd: -4_000_000_000 }))).toHaveLength(0)
  })

  it('相对值和金额都缺席：不触发（窗口不足不是 0）', () => {
    expect(decideStablecoinTriggers(read({ change7dPercent: undefined, change7dUsd: undefined }))).toHaveLength(0)
  })
})

describe('方向翻转：5 日累计符号翻转 且 幅度 ≥ 1%', () => {
  it('正转负且正好 −1.0%：触发，方向按翻转后的符号', () => {
    const hits = decideStablecoinTriggers(read({
      fiveDay: { netFlowUsd: -3_000_000_000, percent: -1, previousNetFlowUsd: 2_000_000_000 }
    }))
    expect(hits).toHaveLength(1)
    expect(hits[0]).toMatchObject({
      ruleId: 'stablecoin-direction-flip',
      direction: 'outflow',
      matchedBy: 'flip'
    })
  })

  it('负转正且 +1.2%：触发，方向是流入', () => {
    const hits = decideStablecoinTriggers(read({
      fiveDay: { netFlowUsd: 3_600_000_000, percent: 1.2, previousNetFlowUsd: -2_000_000_000 }
    }))
    expect(hits[0]).toMatchObject({ ruleId: 'stablecoin-direction-flip', direction: 'inflow' })
  })

  it('翻转了但只有 −0.9%：幅度不够，不触发', () => {
    expect(decideStablecoinTriggers(read({
      fiveDay: { netFlowUsd: -2_700_000_000, percent: -0.9, previousNetFlowUsd: 2_000_000_000 }
    }))).toHaveLength(0)
  })

  it('没有翻转（同号）时，幅度再大也不触发', () => {
    expect(decideStablecoinTriggers(read({
      fiveDay: { netFlowUsd: -9_000_000_000, percent: -3, previousNetFlowUsd: -2_000_000_000 }
    }))).toHaveLength(0)
  })

  it('前一日正好是 0：没有方向可翻，不触发', () => {
    expect(decideStablecoinTriggers(read({
      fiveDay: { netFlowUsd: -6_000_000_000, percent: -2, previousNetFlowUsd: 0 }
    }))).toHaveLength(0)
  })

  it('5 日读数缺席（历史不够）时这条不判，其余规则照常', () => {
    const hits = decideStablecoinTriggers(read({ change1dPercent: -0.6, change1dUsd: -1_800_000_000 }))
    expect(hits.map((hit) => hit.ruleId)).toEqual(['stablecoin-daily-jump'])
  })
})

describe('多条一天同时成立时，一条规则一个结果', () => {
  it('单日与 7 日同日都过线：两条都在，各自带自己的读数', () => {
    const hits = decideStablecoinTriggers(read({
      change1dPercent: -0.6,
      change1dUsd: -1_800_000_000,
      change7dPercent: -1.8,
      change7dUsd: -5_400_000_000,
      fiveDay: { netFlowUsd: -1_500_000_000, percent: -1.1, previousNetFlowUsd: 4_000_000_000 }
    }))
    expect(hits.map((hit) => hit.ruleId)).toEqual([
      'stablecoin-daily-jump',
      'stablecoin-flow-7d',
      'stablecoin-direction-flip'
    ])
    expect(hits.every((hit) => hit.severity === 'medium')).toBe(true)
  })
})

describe('读数是空的就不判', () => {
  it('没有总供给（0 或缺失）：一格都不可信，返回空', () => {
    expect(decideStablecoinTriggers(read({ currentUsd: 0, change1dPercent: -5 }))).toHaveLength(0)
    expect(decideStablecoinTriggers({ change1dPercent: -5 } as StablecoinTriggerInput)).toHaveLength(0)
  })

  it('读数不是有限数（NaN）：当成没有，不猜', () => {
    expect(decideStablecoinTriggers(read({ change1dPercent: Number.NaN, change1dUsd: -2_000_000_000 }))).toHaveLength(1)
    expect(decideStablecoinTriggers(read({ change1dPercent: Number.NaN, change1dUsd: Number.NaN }))).toHaveLength(0)
  })
})

describe('阈值只在 policy 里出现一次', () => {
  it('policy 里的数是文档 §3 定稿的那组', () => {
    expect(stablecoinTriggerPolicy.dailyJump).toEqual({
      outflowPercent: -0.5,
      inflowPercent: 0.3,
      outflowUsd: -1_000_000_000,
      inflowUsd: 1_000_000_000
    })
    expect(stablecoinTriggerPolicy.flow7d).toEqual({
      outflowPercent: -1.5,
      inflowPercent: 1,
      outflowUsd: -3_000_000_000,
      inflowUsd: 3_000_000_000
    })
    expect(stablecoinTriggerPolicy.directionFlip).toEqual({ minimumMagnitudePercent: 1 })
    expect(stablecoinTriggerPolicy.severity).toBe('medium')
  })
})
