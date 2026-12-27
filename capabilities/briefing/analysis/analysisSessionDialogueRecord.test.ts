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

const singleReportProfile: SessionProfile = {
  id: 'positioning',
  questions: [
    { id: 'reasoning', zh: '仓位在说什么', en: 'What the positioning says', shape: 'prose', fatal: false, metrics: [] },
    { id: 'invalidation', zh: '最近的风险在哪', en: 'Where the nearest risk is', shape: 'prose', fatal: false, metrics: [] },
    { id: 'report', zh: '写给客户的一段话', en: 'The note for the reader', shape: 'prose', fatal: true, metrics: [] }
  ],
  narrative: {
    labels: 'positioning',
    sections: [{ key: 'report', from: ['report'] }]
  },
  summaryFrom: 'report'
}

const singleDialogue = (answers: Record<string, string>): Extract<SessionDialogueOutcome, { kind: 'ok' }> => ({
  kind: 'ok',
  narrative: { report: answers.report ?? '这次没拿到。' },
  answers,
  gaps: [],
  missingReadings: [],
  profileId: 'positioning'
})

describe('声明式单段 narrative：只落 report，不再按四段拼', () => {
  it('三问只展示 report：sessionNarrative 只有 report + kind，摘要与两栏副本取这一段', () => {
    const report = 'BTC、ETH 的永续都是新多，费率也到了 93 分位——这波涨是杠杆堆出来的，现在追多的性价比很差。有单的把杠杆降下来。'
    const record = dialogueRecordOf({
      dialogue: singleDialogue({
        reasoning: 'BTC/ETH 都是新多，费率 93 分位。',
        invalidation: '下方密集带与强平带。',
        report
      }),
      profile: singleReportProfile
    })
    expect(record.value.sessionNarrative.report).toBe(report)
    expect(record.value.sessionNarrative.kind).toBe('positioning')
    for (const legacy of ['previous', 'judgement', 'expectation', 'plan']) {
      expect(Object.hasOwn(record.value.sessionNarrative, legacy), legacy).toBe(false)
    }
    expect(record.value.conclusion.summary).toBe('BTC、ETH 的永续都是新多，费率也到了 93 分位——这波涨是杠杆堆出来的，现在追多的性价比很差。')
    expect(record.value.conclusion.change).toBe(report)
    expect(record.value.conclusion.causalChain).toBe(report)
    expect('direction' in record).toBe(false)
    expect('sessionPlan' in record.value).toBe(false)
    expect(record.value.sessionTrace?.map(entry => entry.questionId)).toEqual(['reasoning', 'invalidation', 'report'])
  })

  it('report 没答时只给这一段具名缺口，不补旧四段的缺口', () => {
    const record = dialogueRecordOf({
      dialogue: singleDialogue({ reasoning: '仓位在说什么。', invalidation: '最近风险在哪。' }),
      profile: singleReportProfile
    })
    expect(record.value.conclusion.dataGaps).toContain('「正文」这一段这次没有内容')
    expect(record.value.conclusion.dataGaps.join('\n')).not.toContain('操作建议')
    expect(record.value.conclusion.dataGaps.join('\n')).not.toContain('要盯的三件事')
  })
})

const postCardProfile: SessionProfile = {
  ...singleReportProfile,
  questions: [
    ...singleReportProfile.questions,
    { id: 'postCard', zh: '要不要写成观点卡', en: 'Should this become a view card', shape: 'prose', fatal: false, metrics: [] }
  ]
}

describe('对话档可选观点卡（postCard）', () => {
  it('非空且非「不送」：value 带 postCard.text；不进 sessionTrace、不改 narrative/缺口', () => {
    const report = '别追多，有单的降杠杆。'
    const record = dialogueRecordOf({
      dialogue: singleDialogue({
        reasoning: 'BTC/ETH 都是新多。',
        invalidation: '下方强平带。',
        report,
        postCard: 'BTC 下方强平带贴着现价，先降杠杆。'
      }),
      profile: postCardProfile
    })
    expect(record.value.postCard).toEqual({ text: 'BTC 下方强平带贴着现价，先降杠杆。' })
    expect(record.value.sessionTrace?.map(entry => entry.questionId)).toEqual(['reasoning', 'invalidation', 'report'])
    expect(record.value.sessionNarrative.report).toBe(report)
    expect(record.value.conclusion.dataGaps).toEqual([])
  })

  it.each(['不送', '不送。', '  不送  ', '', '   '])('回答「%s」不产 postCard', (answer) => {
    const record = dialogueRecordOf({
      dialogue: singleDialogue({ report: '别追多。', postCard: answer }),
      profile: postCardProfile
    })
    expect(Object.hasOwn(record.value, 'postCard')).toBe(false)
    expect(record.value.conclusion.dataGaps).toEqual([])
  })

  it('没有 postCard 回答时也不产字段、不落缺口', () => {
    const record = dialogueRecordOf({
      dialogue: singleDialogue({ report: '别追多。' }),
      profile: postCardProfile
    })
    expect(Object.hasOwn(record.value, 'postCard')).toBe(false)
    expect(record.value.conclusion.dataGaps).toEqual([])
  })
})
