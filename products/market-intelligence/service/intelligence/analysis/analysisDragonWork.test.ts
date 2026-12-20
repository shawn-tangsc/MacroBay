import { describe, expect, it } from 'vitest'

import { dragonGapCodes, dragonPricingOf, dragonSurpriseOf, dragonWorkOf, isDragonGapCode } from '@capabilities/macro-research'
import { calendarEventProfile } from '@capabilities/event-watch/browser'
import { dialogueRecordOf } from '../analysis-runtime/analysisSessionDialogueRecord'

/**
 * 辰龙六段记录（用户 2026-12-09）：顺序由角色配置给、缺段不影响落库、缺口只接具名闭集。
 * 这条线**不许**因为内容对不上就丢段或判失败（AGENTS「Never Gate AI Output Behind A Rule」）。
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
    // 配置顺序就是记录顺序：surprise → pricing → transmission → invalidation（结构/边际没有对应问）。
    expect(work.order).toEqual(['surprise', 'structure', 'marginal', 'pricing', 'transmission', 'invalidation'])
    expect(work.sections.map(section => section.key)).toEqual(['surprise', 'pricing', 'transmission', 'invalidation'])
    expect(work.sections.map(section => section.key)).not.toContain('structure')
    // 正文原样保留（不改写、不加兜底句）。
    expect(work.sections[0]!.text).toBe(answers.event)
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
    // 「没查」和「真没有」分开：没有缺口时这一项不存在，不是空数组。
    expect(work.sections.find(section => section.key === 'surprise')!.gap).toBeUndefined()
  })

  it('落库：辰龙那档的摘要里带 dragonWork，别的档没有这个键', () => {
    const record = dialogueRecordOf({
      dialogue: {
        kind: 'ok',
        narrative: { previous: '', judgement: '', expectation: '', plan: '', direction: '震荡' },
        sessionPlan: { suggested: 's', avoid: 'a' },
        answers,
        gaps: [],
        profileId: 'calendar-event'
      } as never,
      profile: calendarEventProfile
    })
    const dragon = (record.value as { dragonWork?: { sections: readonly { key: string }[] } }).dragonWork
    expect(dragon).toBeDefined()
    expect(dragon!.sections.map(section => section.key)).toEqual(['surprise', 'pricing', 'transmission', 'invalidation'])
  })
})

/** 结构化量与每段证据（Chief 2026-12-09 四次补齐里的 1、2、3）。 */
describe('意外/定价的结构化量与每段证据', () => {
  const eventFacts = [
    { metric: 'actual', value: 55.4 },
    { metric: 'consensus', value: 55.0 },
    { metric: 'previous', value: 55.5 }
  ]

  it('① 有事件事实时 surprise 六个字段是真值（取不到的字段就不写）', () => {
    const surprise = dragonSurpriseOf(eventFacts)!
    expect(surprise).toEqual({ actual: 55.4, consensus: 55, previous: 55.5, deviation: 0.4, direction: 'above' })
    expect(surprise.revision).toBeUndefined()
    // 没有 actual 就不写这一段（只记录、不编）。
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

  it('② 段里挂执行层回传的证据；③ 缺口只在真缺时出现且码在闭集里', () => {
    const record = dialogueRecordOf({
      dialogue: {
        kind: 'ok',
        narrative: { previous: '', judgement: '', expectation: '', plan: '', direction: '震荡' },
        sessionPlan: { suggested: 's', avoid: 'a' },
        answers: { event: answers.event, transmission: answers.transmission },
        gaps: [{ questionId: 'pricing', reason: 'slice-empty' }],
        sectionEvidence: { event: ['e1', 'e2'], pricing: [], transmission: ['e9'] },
        profileId: 'calendar-event'
      } as never,
      profile: calendarEventProfile,
      facts: eventFacts,
      observedAt: '2026-12-09T00:00:00.000Z'
    })
    const dragon = (record.value as { dragonWork?: { sections: readonly { key: string; evidenceRefs: readonly string[]; gap?: { code: string } }[]; surprise?: unknown } }).dragonWork!
    const surprise = dragon.sections.find(section => section.key === 'surprise')!
    expect(surprise.evidenceRefs).toEqual(['e1', 'e2'])
    const pricing = dragon.sections.find(section => section.key === 'pricing')!
    expect(pricing.gap?.code).toBe('no-new-reading')
    expect(dragonGapCodes).toContain(pricing.gap!.code)
    // 没有缺口的段不带 gap 键。
    expect(surprise.gap).toBeUndefined()
    expect(dragon.surprise).toMatchObject({ actual: 55.4, direction: 'above' })
  })
})
