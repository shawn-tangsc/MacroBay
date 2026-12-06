import { describe, expect, it } from 'vitest'

import {
  buildSessionOpenQuestionMessage,
  composeSessionNarrative,
  failurePolicyOf,
  parsePlanLines,
  parseSessionOpenChip,
  sessionOpenQuestions,
  untracedProseNumber
} from './analysisSessionDialoguePrototype'

/**
 * 「一问一答、说人话」原型（用户 2026-12-06）：四问、每问只带该轮要的东西、末尾一行芯片、
 * 数字必须能在快照里找到出处。这里只证明能判，不接生产链路。
 */
describe('四问一答的原型件', () => {
  it('asks one thing per turn, carries the earlier answers, and never JSON', () => {
    const [previous] = buildSessionOpenQuestionMessage({ question: sessionOpenQuestions[0]!, language: 'zh-CN' })
    expect(previous!.content).toContain('上一轮读数怎么变的')
    expect(previous!.content).toContain('不要 JSON')
    const [third] = buildSessionOpenQuestionMessage({
      question: sessionOpenQuestions[2]!, language: 'zh-CN',
      previousAnswers: [{ id: 'previous', text: '15 分钟从 -0.16% 转到 +0.31%。' }]
    })
    expect(third!.content).toContain('前面几问的答案')
    expect(third!.content).toContain('-0.16%')
    expect(third!.content).not.toContain('15 分钟从 -0.16% 转到 +0.31% 的 JSON 结构')
  })

  it('pulls the tiny chip line out of prose, and refuses to guess one', () => {
    expect(parseSessionOpenChip('……偏弱。\n方向：偏空｜置信度：中')).toEqual({ direction: '偏空', confidence: '中' })
    expect(parseSessionOpenChip('方向：震荡')).toEqual({ direction: '震荡' })
    expect(parseSessionOpenChip('就是偏空吧')).toEqual({})
  })

  it('keeps the two hard questions fatal and turns the other three into gaps', () => {
    expect(failurePolicyOf('previous')).toBe('fail-run')
    expect(failurePolicyOf('judgement')).toBe('fail-run')
    for (const id of ['expectation', 'plan', 'chip'] as const) expect(failurePolicyOf(id)).toBe('gap-section')
  })

  it('parses the two fixed plan lines and composes the narrative in order', () => {
    const plan = parsePlanLines('这一盘别追高。\n建议：等回踩确认再分批\n避免：在第一根放量里追')
    expect(plan).toEqual({ suggested: '等回踩确认再分批', avoid: '在第一根放量里追' })
    const narrative = composeSessionNarrative([
      { id: 'previous', text: '上一轮 15 分钟从 -0.16% 转到 +0.31%。' },
      { id: 'plan', text: '这一盘别追高。' },
      { id: 'chip', text: '方向：偏空｜置信度：中' }
    ])
    expect(narrative.split('\n\n')).toHaveLength(2)
    expect(narrative).not.toContain('方向：偏空')
  })

  it('rejects a percentage the snapshot does not hold, naming the sentence and the number', () => {
    const bad = untracedProseNumber({
      text: '上一轮 15 分钟从 -0.16% 转到 +0.31%。成交放大到 3.7%。',
      snapshotNumbers: [-0.16, 0.31]
    })
    expect(bad).toEqual({ sentence: '成交放大到 3.7%。', number: '3.7%' })
    // 快照里有的数照过，整百分点写法也照过。
    expect(untracedProseNumber({ text: '24 小时 -2.24%。', snapshotNumbers: [-2.24] })).toBeUndefined()
    expect(untracedProseNumber({ text: '约 3%。', snapshotNumbers: [3.1] })).toBeUndefined()
  })
})
