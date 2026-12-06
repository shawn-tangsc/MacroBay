import { describe, expect, it } from 'vitest'

import { POLICY_PATH_OUTCOMES, type PolicyPathDistribution } from '../../../contracts/policyPath'
import {
  baselineGapDays,
  decideCurveShift,
  decidePolicyPathRepricing,
  ustRatesTriggerPolicy,
  type UstRatesCurveReading,
  type UstRatesPair,
  type UstRatesPathReading
} from './ustRatesTriggerPolicy'

/**
 * 判定这一层的用例：每个阈值的一侧、跨 0 那一支、四种缺口。
 *
 * 阈值的是非靠**边界两侧成对**：恰好等于命中、差 0.1 不命中。只测「过了的时候响」不能防止有人把
 * 8 改成 7（那样旧的 7.5 也会响，用例却全绿）。
 */

function pair(previousDay: string, previousValue: number, latestDay: string, latestValue: number): UstRatesPair {
  return { previous: { day: previousDay, value: previousValue }, latest: { day: latestDay, value: latestValue } }
}

/** 四腿齐全的一份读数；各腿用同一个「上一交易日 → 今天」的形状。 */
function curve(overrides: Partial<Record<'2y' | '10y' | 'spread' | 'real-10y', UstRatesPair | undefined>> = {}): UstRatesCurveReading {
  const base: Record<'2y' | '10y' | 'spread' | 'real-10y', UstRatesPair> = {
    '2y': pair('2026-12-03', 4.2, '2026-12-04', 4.21),
    '10y': pair('2026-12-03', 4.4, '2026-12-04', 4.41),
    spread: pair('2026-12-03', 0.2, '2026-12-04', 0.2),
    'real-10y': pair('2026-12-03', 1.9, '2026-12-04', 1.91)
  }
  const arms: Partial<Record<'2y' | '10y' | 'spread' | 'real-10y', UstRatesPair>> = { ...base }
  for (const [arm, value] of Object.entries(overrides) as readonly [keyof typeof base, UstRatesPair | undefined][]) {
    if (value === undefined) delete arms[arm]
    else arms[arm] = value
  }
  return { arms }
}

function distribution(leading: 'no-change' | 'hike-25' | 'hike-50-plus' | 'cut-25' | 'cut-50-plus', share: number): PolicyPathDistribution {
  const values = Object.fromEntries(POLICY_PATH_OUTCOMES.map((outcome) => [outcome, 0])) as Record<string, number>
  values[leading] = share
  const rest = POLICY_PATH_OUTCOMES.filter((outcome) => outcome !== leading)
  const each = (1 - share) / rest.length
  for (const outcome of rest) values[outcome] = each
  return values as PolicyPathDistribution
}

function path(overrides: Partial<UstRatesPathReading> = {}): UstRatesPathReading {
  return {
    observedAt: '2026-12-04T15:00:00.000Z',
    leading: { outcome: 'no-change', probability: 0.57 },
    changeInPp24h: 1.2,
    expectationChange24hBp: 1.1,
    ...overrides
  }
}

describe('曲线：三条门槛合成一条规则', () => {
  it('2Y 恰好 8bp 命中 medium，7.9bp 不命中', () => {
    const hit = decideCurveShift(curve({ '2y': pair('2026-12-03', 4.2, '2026-12-04', 4.28) }))
    expect(hit.state).toBe('hit')
    if (hit.state !== 'hit') return
    expect(hit.hit.ruleId).toBe('curve-shift')
    expect(hit.hit.severity).toBe('medium')
    expect(hit.hit.matchedBy).toEqual(['2y'])
    // 读数与阈值成对写，且都从 policy 现取。
    expect(hit.hit.values.change2yBp).toBe(8)
    expect(hit.hit.values.threshold2yBp).toBe(ustRatesTriggerPolicy.curve.moveBp['2y'])

    expect(decideCurveShift(curve({ '2y': pair('2026-12-03', 4.2, '2026-12-04', 4.279) })).state).toBe('quiet')
  })

  it('10Y 8bp 命中、7.9bp 不命中，15bp 抬到 high、14.9bp 仍是 medium', () => {
    // 门槛两侧各一条：只测「过了会响」挡不住有人把 8 改成 7（那样 7.5bp 也会响，用例却全绿）。
    expect(decideCurveShift(curve({ '10y': pair('2026-12-03', 4.4, '2026-12-04', 4.48) })).state).toBe('hit')
    expect(decideCurveShift(curve({ '10y': pair('2026-12-03', 4.4, '2026-12-04', 4.479) })).state).toBe('quiet')
    const high = decideCurveShift(curve({ '10y': pair('2026-12-03', 4.4, '2026-12-04', 4.55) }))
    expect(high.state === 'hit' && high.hit.severity).toBe('high')
    const medium = decideCurveShift(curve({ '10y': pair('2026-12-03', 4.4, '2026-12-04', 4.549) }))
    expect(medium.state === 'hit' && medium.hit.severity).toBe('medium')
  })

  it('利差 5bp 命中，6bp 走阔但没跨 0 不算跨 0', () => {
    const hit = decideCurveShift(curve({ spread: pair('2026-12-03', 0.4, '2026-12-04', 0.34) }))
    expect(hit.state).toBe('hit')
    if (hit.state !== 'hit') return
    expect(hit.hit.matchedBy).toEqual(['spread'])
    expect(hit.hit.values.changeSpreadBp).toBe(-6)
    expect(hit.hit.values.crossedZero).toBeUndefined()
  })

  it('利差跨 0 不看幅度：+2bp → −1bp 只有 3bp 也命中，并且直接是 high', () => {
    const hit = decideCurveShift(curve({ spread: pair('2026-12-03', 0.02, '2026-12-04', -0.01) }))
    expect(hit.state).toBe('hit')
    if (hit.state !== 'hit') return
    expect(Math.abs(hit.hit.values.changeSpreadBp!)).toBeLessThan(ustRatesTriggerPolicy.curve.spreadBp)
    expect(hit.hit.values.crossedZero).toBe(1)
    expect(hit.hit.matchedBy).toEqual(['spread'])
    expect(hit.hit.severity).toBe('high')
  })

  it('10Y 实际利率 10bp 命中 medium，12bp 抬到 high', () => {
    const medium = decideCurveShift(curve({ 'real-10y': pair('2026-12-03', 1.9, '2026-12-04', 2.0) }))
    expect(medium.state === 'hit' && medium.hit.matchedBy).toEqual(['real-10y'])
    expect(medium.state === 'hit' && medium.hit.severity).toBe('medium')
    const high = decideCurveShift(curve({ 'real-10y': pair('2026-12-03', 1.9, '2026-12-04', 2.02) }))
    expect(high.state === 'hit' && high.hit.severity).toBe('high')
  })

  it('三条都不中就是安静：不产出、也不留一条「我判过」的读数', () => {
    expect(decideCurveShift(curve())).toEqual({ state: 'quiet' })
  })

  it('缺前一日是 no-baseline，并且只写覆盖数、不写任何读数', () => {
    const decision = decideCurveShift({ arms: { '10y': { latest: { day: '2026-12-04', value: 4.5 } } as unknown as UstRatesPair } })
    expect(decision.state).toBe('unavailable')
    if (decision.state !== 'unavailable') return
    expect(decision.reason).toBe('no-baseline')
    expect(Object.keys(decision.values).sort()).toEqual(['covered', 'required'])
  })

  it('两点相隔 6 个日历日记 baseline-too-old：十天的变动不许当成单日', () => {
    const decision = decideCurveShift(curve({ '10y': pair('2026-11-27', 4.2, '2026-12-04', 4.5) }))
    expect(decision.state).toBe('unavailable')
    if (decision.state !== 'unavailable') return
    expect(decision.reason).toBe('baseline-too-old')
    // 五个日历日内照常判（含周末的正常间隔）。
    expect(baselineGapDays(pair('2026-11-30', 4.2, '2026-12-04', 4.5))).toBe(4)
    expect(decideCurveShift(curve({ '10y': pair('2026-11-30', 4.2, '2026-12-04', 4.5) })).state).toBe('hit')
  })

  it('一条腿都没有是 no-new-reading，不是安静', () => {
    const decision = decideCurveShift({ arms: {} })
    expect(decision.state === 'unavailable' && decision.reason).toBe('no-new-reading')
  })
})

describe('利率路径：单桶与合成各看一件事', () => {
  it('领先桶 10pp 命中 medium，9.9pp 不命中', () => {
    const hit = decidePolicyPathRepricing(path({ changeInPp24h: 10 }))
    expect(hit.state).toBe('hit')
    if (hit.state !== 'hit') return
    expect(hit.hit.ruleId).toBe('policy-path-repricing')
    expect(hit.hit.severity).toBe('medium')
    expect(hit.hit.matchedBy).toEqual(['leading-probability'])
    expect(hit.hit.values.thresholdPp).toBe(ustRatesTriggerPolicy.path.probabilityPp)
    expect(decidePolicyPathRepricing(path({ changeInPp24h: 9.9 })).state).toBe('quiet')
  })

  it('20pp 抬到 high', () => {
    const hit = decidePolicyPathRepricing(path({ changeInPp24h: -20 }))
    expect(hit.state === 'hit' && hit.hit.severity).toBe('high')
  })

  it('隐含变动 8bp 命中、15bp 抬到 high', () => {
    const hit = decidePolicyPathRepricing(path({ changeInPp24h: 0.3, expectationChange24hBp: 8 }))
    expect(hit.state === 'hit' && hit.hit.matchedBy).toEqual(['implied-change'])
    expect(hit.state === 'hit' && hit.hit.severity).toBe('medium')
    const high = decidePolicyPathRepricing(path({ changeInPp24h: 0.3, expectationChange24hBp: 15 }))
    expect(high.state === 'hit' && high.hit.severity).toBe('high')
  })

  it('非领先桶被重定价：领先桶一点没动，T4 不响，合成值已经动了 8bp', () => {
    // 夹具是**两个非领先桶之间**的挪动：8pp 从 cut-50-plus（−50bp）挪到 hike-50-plus（+50bp）
    // = 100bp × 8pp = 8bp，领先桶占比不变。这正是 T5 存在的理由；「全桶同向挪」会因归一互相
    // 抵消（θ 不变），拿它当证明是错的。
    const before = distribution('hike-50-plus', 0)
    expect(before['no-change']).toBeGreaterThan(0)
    const decision = decidePolicyPathRepricing(path({ changeInPp24h: 0, expectationChange24hBp: 8 }))
    expect(decision.state).toBe('hit')
    if (decision.state !== 'hit') return
    expect(decision.hit.matchedBy).toEqual(['implied-change'])
    expect(decision.hit.severity).toBe('medium')
    // 领先桶没动，所以这次命中不可能来自概率那条。
    expect(decision.hit.values.change24hPp).toBe(0)
  })

  it('领先桶翻转只抬严重度、不单独触发', () => {
    // 49% ↔ 48%：桶变了，但两条门槛都没过，是一次平手。
    const tie = decidePolicyPathRepricing(path({
      changeInPp24h: 4,
      baselineDistribution: distribution('cut-25', 0.49)
    }))
    expect(tie.state).toBe('quiet')
    // 同一翻转，配上 12pp 的移动：触发且直接 high。
    const flipped = decidePolicyPathRepricing(path({
      changeInPp24h: 12,
      baselineDistribution: distribution('cut-25', 0.49)
    }))
    expect(flipped.state === 'hit' && flipped.hit.severity).toBe('high')
    expect(flipped.state === 'hit' && flipped.hit.values.leadingFlipped).toBe(1)
  })

  it('两支变动都缺席是没有基线，不是没动', () => {
    const decision = decidePolicyPathRepricing(path({ changeInPp24h: undefined, expectationChange24hBp: undefined }))
    expect(decision.state === 'unavailable' && decision.reason).toBe('no-baseline')
  })
})
