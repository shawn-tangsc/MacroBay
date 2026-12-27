import { describe, expect, it } from 'vitest'

import type { StructuredModelMessage } from '@platform/ai/invocation/structuredModelInvocationTypes'

import {
  runSessionDialogueForProfile,
  type SessionDialogueEngineProfile
} from './sessionDialogueEngine'

const profile: SessionDialogueEngineProfile = {
  id: 'positioning',
  questions: [
    { id: 'reasoning', zh: '仓位在说什么', en: 'What the positioning says', metrics: [], fatal: true, shape: 'prose' },
    { id: 'report', zh: '写给客户的一段话', en: 'The note for the reader', metrics: [], fatal: true, shape: 'prose' },
    // 故意标 fatal：观点卡问在平台侧仍必须是可选问，失败不能拖垮分析。
    { id: 'postCard', zh: '要不要写成观点卡', en: 'Should this become a view card', metrics: [], fatal: true, shape: 'prose' }
  ],
  chipQuestionId: null,
  planQuestionId: null,
  narrative: { sections: [{ key: 'report', from: ['report'] }] }
}

const REPORT = '别追多，有单的降杠杆；跌破 46800 且 24 小时持仓转减就再重看。'

async function runWith(postCardReply: Readonly<{ ok: true; text: string } | Readonly<{ ok: false; errorCode: string }>>) {
  const answers = ['BTC/ETH 都是新多，费率 93 分位。', REPORT]
  const seen: Array<readonly StructuredModelMessage[]> = []
  let index = 0
  const outcome = await runSessionDialogueForProfile({
    runId: 'mi-ar-postcard',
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
    invokeText: async ({ messages }) => {
      seen.push(messages)
      if (index < answers.length) return { ok: true, text: answers[index++]! }
      index += 1
      return postCardReply
    }
  })
  return { outcome, seen }
}

describe('对话档可选观点卡问（postCard）', () => {
  it('正常回答：答案进 answers，观点卡问的提示里带着前几问原文（报告正文）', async () => {
    const { outcome, seen } = await runWith({ ok: true, text: 'BTC 下方强平带贴着现价，先降杠杆。' })
    expect(outcome.kind).toBe('ok')
    if (outcome.kind !== 'ok') return
    expect(outcome.answers.postCard).toBe('BTC 下方强平带贴着现价，先降杠杆。')
    expect(outcome.gaps).toEqual([])
    expect(seen[2]!.some(message => message.content.includes(REPORT))).toBe(true)
  })

  it('回答「不送」：答案原样进 answers，不落缺口', async () => {
    const { outcome } = await runWith({ ok: true, text: '不送' })
    expect(outcome.kind).toBe('ok')
    if (outcome.kind !== 'ok') return
    expect(outcome.answers.postCard).toBe('不送')
    expect(outcome.gaps).toEqual([])
  })

  it('观点卡问调用失败：分析仍成功、无缺口、不写缺口句', async () => {
    const { outcome } = await runWith({ ok: false, errorCode: 'provider-error' })
    expect(outcome.kind).toBe('ok')
    if (outcome.kind !== 'ok') return
    expect(Object.hasOwn(outcome.answers, 'postCard')).toBe(false)
    expect(outcome.gaps).toEqual([])
    expect(outcome.narrative.report).toBe(REPORT)
  })

  it('观点卡问空答：同样按不送处理，不影响分析成功', async () => {
    const { outcome } = await runWith({ ok: true, text: '   ' })
    expect(outcome.kind).toBe('ok')
    if (outcome.kind !== 'ok') return
    expect(Object.hasOwn(outcome.answers, 'postCard')).toBe(false)
    expect(outcome.gaps).toEqual([])
  })
})
