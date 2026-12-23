import { describe, expect, it } from 'vitest'

import type { SessionProfile } from '@capabilities/shared-contracts'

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
