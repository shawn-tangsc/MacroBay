import { describe, expect, it } from 'vitest'

import { ustRatesProfile } from '@capabilities/macro-research'

import type { SessionDialogueOutcome } from './analysisSessionDialogueExecution'
import { dialogueRecordOf } from './analysisSessionDialogueRecord'

const dialogue = (answers: Record<string, string>): Extract<SessionDialogueOutcome, { kind: 'ok' }> => ({
  kind: 'ok',
  narrative: {
    previous: answers.conclusion ?? '这次没拿到。',
    judgement: answers.why ?? '这次没拿到。',
    expectation: '这次没拿到。',
    plan: answers.plan ?? '这次没拿到。'
  },
  answers,
  gaps: [],
  missingReadings: [],
  profileId: 'ust-rates'
})

const answers = {
  conclusion: '对风险资产偏空，置信度中，管到下次 FOMC 前。',
  why: '实际利率仍在高位。',
  pricing: '政策定价已走到八成。',
  invalidation: '若 10 年期收益率再上一个台阶则推翻。',
  plan: '先看下一个 CPI。\n建议：控制久期风险资产敞口。\n避免：追高长久期资产。\n数据截至：2026-12-24 16:37 UTC'
}

describe('briefing 记录层对 ust-rates 档的适配（2026-12-25）', () => {
  it('缺段落提示用 ust-rates 自己的四段标题（不是旧通用标题）', () => {
    const record = dialogueRecordOf({
      dialogue: dialogue({
        conclusion: answers.conclusion,
        why: answers.why,
        pricing: answers.pricing,
        invalidation: answers.invalidation
      }),
      profile: ustRatesProfile,
      observedAt: '2026-12-24T16:37:00.000Z'
    })
    expect(record.value.conclusion.dataGaps).toContain('「接下来看什么、怎么做」这一段这次没有内容')
  })

  it('dragonWork 六段按 profile.dragonSectionSources 取（surprise←why、pricing←pricing、invalidation←invalidation）', () => {
    const record = dialogueRecordOf({
      dialogue: dialogue(answers),
      profile: ustRatesProfile,
      observedAt: '2026-12-24T16:37:00.000Z'
    })
    const work = record.value.dragonWork
    expect(work?.sections.map(section => section.key)).toEqual(['surprise', 'pricing', 'invalidation'])
    expect(work?.sections.find(section => section.key === 'surprise')?.text).toBe(answers.why)
    expect(work?.sections.find(section => section.key === 'pricing')?.text).toBe(answers.pricing)
    expect(work?.sections.find(section => section.key === 'invalidation')?.text).toBe(answers.invalidation)
  })
})
