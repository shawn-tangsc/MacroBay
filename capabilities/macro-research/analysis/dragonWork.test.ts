import { describe, expect, it } from 'vitest'

import { dragonGapCodes, dragonPricingOf, dragonSurpriseOf, dragonWorkOf, isDragonGapCode } from '@capabilities/macro-research'
import { calendarEventProfile } from '@capabilities/event-watch/browser'

/**
 * 辰龙六段记录与结构化量：顺序由角色配置给、缺段不影响落库、缺口只接具名闭集。
 * 产品 `dialogueRecordOf` 把 dragonWork 写进记录的集成断言留在产品 analysis-runtime。
 */
const answers = {
  event: '美国 12 月 ISM 制造业 55.4，高于预期 55.0、前值 55.5。',
  variables: '10 年期 4.31%，单日 +1bp。',
  transmission: '贴现率不动 → 成长股先受益；时滞 1–3 天，衰减。',
  pricing: '下次会议定价 97%，24 小时未变。',
  scenarios: '乐观：概率回落到 90 以下；中性：维持；悲观：跳升。'
}

describe('辰龙六段记录', () => {
  it('按角色配置的顺序产出六段里有的那几段，缺的段直接不存在（不是失败、不是缺口句）', () => {
    const work = dragonWorkOf({ order: calendarEventProfile.dragonSectionOrder!, answers })
    expect(work.order).toEqual(['surprise', 'structure', 'marginal', 'pricing', 'transmission', 'invalidation'])
    expect(work.sections.map(section => section.key)).toEqual(['surprise', 'pricing', 'transmission', 'invalidation'])
    expect(work.sections[0]!.text).toBe(answers.event)
  })

  it('辰龙宏观解读新六问：四个旧段键按新问 id 取（conclusion / pricing / why / invalidation）', () => {
    const work = dragonWorkOf({
      order: ['surprise', 'structure', 'marginal', 'pricing', 'transmission', 'invalidation'],
      answers: {
        conclusion: '对风险资产偏空，置信度中，管到下次 FOMC 前。',
        why: '实际利率仍在高位，下次会议加息定价升到八成。',
        pricing: '政策定价已走到八成，利率仍在一年高位。',
        invalidation: '若 10 年期收益率再上一个台阶则推翻。',
        plan: '先看下一个 CPI。'
      }
    })
    expect(work.sections.map(section => section.key)).toEqual(['surprise', 'pricing', 'transmission', 'invalidation'])
    expect(work.sections.find(section => section.key === 'surprise')!.text).toContain('实际利率')
    expect(work.sections.find(section => section.key === 'transmission')!.text).toContain('实际利率')
    expect(work.sections.find(section => section.key === 'invalidation')!.text).toContain('10 年期')
  })

  it('带具名缺口的段才写一段空正文；缺口码必须在闭集里', () => {
    const work = dragonWorkOf({
      order: ['surprise', 'pricing'],
      answers: { event: answers.event },
      gaps: { pricing: { code: 'no-new-reading', tried: ['policy-path-market'], observedAt: '2026-12-09T00:00:00.000Z' } }
    })
    const pricing = work.sections.find(section => section.key === 'pricing')!
    expect(pricing).toMatchObject({ text: '', gap: { code: 'no-new-reading' } })
    for (const code of dragonGapCodes) expect(isDragonGapCode(code)).toBe(true)
    expect(isDragonGapCode('something-else')).toBe(false)
    expect(work.sections.find(section => section.key === 'surprise')!.gap).toBeUndefined()
  })
})

describe('意外/定价的结构化量', () => {
  const eventFacts = [
    { metric: 'actual', value: 55.4 },
    { metric: 'consensus', value: 55.0 },
    { metric: 'previous', value: 55.5 }
  ]

  it('① 有事件事实时 surprise 六个字段是真值（取不到的字段就不写）', () => {
    const surprise = dragonSurpriseOf(eventFacts)!
    expect(surprise).toEqual({ actual: 55.4, consensus: 55, previous: 55.5, deviation: 0.4, direction: 'above' })
    expect(surprise.revision).toBeUndefined()
    expect(dragonSurpriseOf([{ metric: 'consensus', value: 55 }])).toBeUndefined()
  })

  it('定价段从政策路径事实取真值', () => {
    const pricing = dragonPricingOf([
      { metric: 'policy-target-range', value: '3.75%-4.00%', observedAt: '2026-12-09T00:00:00.000Z' },
      { metric: 'policy-implied-probability', value: 97, observedAt: '2026-12-09T00:00:00.000Z' },
      { metric: 'policy-expectation-change-24h', value: -0.1 }
    ])!
    expect(pricing).toEqual({ policyRange: '3.75%-4.00%', impliedProbability: 97, impliedChangeBp: -0.1, asOf: '2026-12-09T00:00:00.000Z' })
    expect(dragonPricingOf([])).toBeUndefined()
  })
})
