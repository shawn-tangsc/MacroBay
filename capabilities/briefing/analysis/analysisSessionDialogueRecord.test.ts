import { describe, expect, it } from 'vitest'

import type { SessionProfile } from '@capabilities/shared-contracts'
import { ustRatesProfile } from '@capabilities/macro-research'

import type { SessionDialogueOutcome } from './analysisSessionDialogueExecution'
import { dialogueRecordOf } from './analysisSessionDialogueRecord'

const positioningProfile: SessionProfile = {
  id: 'positioning',
  questions: [
    { id: 'previous', zh: '建议', en: 'Advice', shape: 'prose', fatal: true, metrics: [] },
    { id: 'judgement', zh: '依据', en: 'Basis', shape: 'prose', fatal: true, metrics: [] },
    { id: 'expectation', zh: '要盯的三件事', en: 'Watch', shape: 'prose', fatal: false, metrics: [] },
    { id: 'plan', zh: '什么情况下改口', en: 'Flip', shape: 'prose', fatal: false, metrics: [] }
  ],
  narrative: {
    labels: 'positioning',
    sections: [
      { key: 'previous', from: ['previous'] },
      { key: 'judgement', from: ['judgement'] },
      { key: 'expectation', from: ['expectation'] },
      { key: 'plan', from: ['plan'] }
    ]
  },
  summaryFrom: 'previous'
}

const dialogue = (answers: Record<string, string>): Extract<SessionDialogueOutcome, { kind: 'ok' }> => ({
  kind: 'ok',
  narrative: {
    previous: answers.previous ?? '这次没拿到。',
    judgement: answers.judgement ?? '这次没拿到。',
    expectation: answers.expectation ?? '这次没拿到。',
    plan: answers.plan ?? '这次没拿到。'
  },
  answers,
  gaps: [],
  missingReadings: [],
  profileId: 'positioning'
})

describe('dialogueRecordOf 对无 chip/plan 档的处理', () => {
  it('没有方向题时不写 direction（不落 undecided），也没有 sessionPlan', () => {
    const record = dialogueRecordOf({
      dialogue: dialogue({
        previous: '别追多，有多单的降杠杆。',
        judgement: 'OI 24 小时 +4.8%，费率 +0.021%。',
        expectation: '盯 00:00 UTC 结算。',
        plan: 'OI 转减且价格收回就改口。'
      }),
      profile: positioningProfile
    })
    expect('direction' in record).toBe(false)
    expect('direction' in record.value.conclusion).toBe(false)
    expect('sessionPlan' in record.value).toBe(false)
    expect(record.value.conclusion.summary).toBe('别追多，有多单的降杠杆。')
    expect(record.value.sessionNarrative.plan).toBe('OI 转减且价格收回就改口。')
  })

  it('四段缺段落按档位标签点名，step 映射只认 profile 声明的 chip/plan 题', () => {
    const record = dialogueRecordOf({
      dialogue: dialogue({
        previous: '别追多。',
        judgement: 'OI 24 小时 +4.8%。',
        expectation: '盯结算。'
      }),
      profile: positioningProfile
    })
    const gaps = record.value.conclusion.dataGaps
    expect(gaps).toContain('「什么情况下改口」这一段这次没有内容')
    const traceIds = (record.value.sessionTrace ?? []).map(entry => entry.questionId)
    expect(traceIds).not.toContain('action')
  })

  it('未声明 planQuestionId 时，问题 id plan 不被映射成 action', () => {
    const record = dialogueRecordOf({
      dialogue: dialogue({
        previous: '别追多。',
        judgement: 'OI 24 小时 +4.8%。',
        expectation: '盯结算。',
        plan: 'OI 转减且价格收回就改口。'
      }),
      profile: positioningProfile
    })
    const traceIds = (record.value.sessionTrace ?? []).map(entry => entry.questionId)
    expect(traceIds).toContain('plan')
    expect(traceIds).not.toContain('action')
  })
})

describe('辰龙宏观解读五问的记录映射（2026-12-25，无 chip/direction）', () => {
  it('previous←conclusion、judgement←why、expectation←pricing+invalidation、plan←plan；summaryFrom=conclusion', () => {
    const answers = {
      conclusion: '对风险资产偏空，置信度中，管到下次 FOMC 前。后面的解释不上屏。',
      why: '实际利率仍在高位，下次会议加息定价升到八成。',
      pricing: '政策定价已走到八成，利率仍在一年高位。',
      invalidation: '若 10 年期收益率再上一个台阶则推翻。',
      plan: '先看下一个 CPI。\n建议：控制久期风险资产敞口。\n避免：追高长久期资产。\n数据截至：2026-12-24 16:37 UTC',
    }
    const record = dialogueRecordOf({
      dialogue: {
        kind: 'ok',
        narrative: {
          previous: '这次没拿到。', judgement: '这次没拿到。', expectation: '这次没拿到。', plan: '这次没拿到。'
        },
        answers,
        gaps: [],
        missingReadings: [],
        profileId: 'ust-rates'
      } as never,
      profile: ustRatesProfile,
      observedAt: '2026-12-24T16:37:00.000Z'
    })
    expect(record.value.sessionNarrative.previous).toBe(answers.conclusion)
    expect(record.value.sessionNarrative.judgement).toBe(answers.why)
    expect(record.value.sessionNarrative.expectation).toBe(`${answers.pricing}\n\n${answers.invalidation}`)
    expect(record.value.sessionNarrative.plan).toContain('先看下一个 CPI')
    expect(record.value.conclusion.summary).toBe('对风险资产偏空，置信度中，管到下次 FOMC 前。')
    expect('direction' in record).toBe(false)
    expect('direction' in record.value.conclusion).toBe(false)
    expect('judged' in record.value).toBe(false)
    expect(record.value.sessionTrace?.map(entry => entry.questionId)).toEqual([
      'conclusion', 'why', 'pricing', 'invalidation', 'action'
    ])
  })
})
