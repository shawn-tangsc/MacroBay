import { describe, expect, it } from 'vitest'

import { dragonGapCodes } from '@capabilities/macro-research'
import { calendarEventProfile } from '@capabilities/event-watch/browser'
import { dialogueRecordOf } from '../catalogs/analysisSessionDialogueRecord'

/**
 * 产品对话记录把能力辰龙六段写入摘要的集成断言；纯能力六段/结构化量用例已迁回
 * `capabilities/macro-research/analysis/dragonWork.test.ts`。
 */
const answers = {
  event: '美国 12 月 ISM 制造业 55.4，高于预期 55.0、前值 55.5。',
  variables: '10 年期 4.31%，单日 +1bp。',
  transmission: '贴现率不动 → 成长股先受益；时滞 1–3 天，衰减。',
  pricing: '下次会议定价 97%，24 小时未变。',
  scenarios: '乐观：概率回落到 90 以下；中性：维持；悲观：跳升。'
}

describe('辰龙六段记录落库集成', () => {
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
      facts: [{ metric: 'actual', value: 55.4 }, { metric: 'consensus', value: 55.0 }, { metric: 'previous', value: 55.5 }],
      observedAt: '2026-12-09T00:00:00.000Z'
    })
    const dragon = (record.value as { dragonWork?: { sections: readonly { key: string; evidenceRefs: readonly string[]; gap?: { code: string } }[]; surprise?: unknown } }).dragonWork!
    const surprise = dragon.sections.find(section => section.key === 'surprise')!
    expect(surprise.evidenceRefs).toEqual(['e1', 'e2'])
    const pricing = dragon.sections.find(section => section.key === 'pricing')!
    expect(pricing.gap?.code).toBe('no-new-reading')
    expect(dragonGapCodes).toContain(pricing.gap!.code)
    expect(surprise.gap).toBeUndefined()
    expect(dragon.surprise).toMatchObject({ actual: 55.4, direction: 'above' })
  })
})
