import { describe, expect, it } from 'vitest'

import {
  runSessionDialogueForProfile,
  type SessionDialogueEngineProfile
} from './sessionDialogueEngine'

const profile: SessionDialogueEngineProfile = {
  id: 'positioning',
  questions: [
    { id: 'reasoning', zh: '仓位在说什么', en: 'What the positioning says', metrics: [], fatal: false, shape: 'prose' },
    { id: 'invalidation', zh: '最近的风险在哪', en: 'Where the nearest risk is', metrics: [], fatal: false, shape: 'prose' },
    { id: 'report', zh: '写给客户的一段话', en: 'The note for the reader', metrics: [], fatal: false, shape: 'prose' }
  ],
  chipQuestionId: null,
  planQuestionId: null,
  narrative: {
    sections: [{ key: 'report', from: ['report'] }]
  }
}

describe('单段 narrative 档（只展示 report）', () => {
  it('只产出 report 一个段键，不补旧四段、不产 direction/sessionPlan', async () => {
    const answers = [
      'BTC/ETH 都是新多，费率 93 分位。',
      '最近风险是下方密集带与强平带。',
      '别追多，有单的降杠杆；跌破 46800 且 24 小时持仓转减就再重看。'
    ]
    let index = 0
    const outcome = await runSessionDialogueForProfile({
      runId: 'mi-ar-single',
      asOf: '2026-12-25T00:00:00.000Z',
      profile,
      facts: [],
      evidenceRefs: [],
      language: 'zh-CN',
      signal: undefined,
      directionTerms: ['偏多', '偏空', '震荡'],
      metricName: () => undefined,
      now: () => '2026-12-25T00:00:00.000Z',
      timeoutMs: 30_000,
      invokeText: async () => ({ ok: true, text: answers[index++] ?? '' })
    })
    expect(outcome.kind).toBe('ok')
    if (outcome.kind !== 'ok') return
    expect(outcome.narrative.report).toBe(answers[2])
    for (const legacy of ['previous', 'judgement', 'expectation', 'plan', 'direction', 'confidence']) {
      expect(Object.hasOwn(outcome.narrative, legacy), legacy).toBe(false)
    }
    expect(Object.hasOwn(outcome, 'sessionPlan')).toBe(false)
    expect(Object.keys(outcome.answers).sort()).toEqual(['invalidation', 'reasoning', 'report'])
  })
})
