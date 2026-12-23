import { describe, expect, it } from 'vitest'

import { eventKindOfWeightedScoreAnswer, newsWeightedScoreQuestion } from './newsWeightedScore'

describe('第一问的 13 类事件类（S4 写回）', () => {
  it('题面按 8 行格式问（多一行 eventKind）', () => {
    expect(newsWeightedScoreQuestion({ title: '某公司 CEO 辞任' })).toContain('按上面的 8 行格式回答')
  })

  it('eventKind 缺或不在闭集里只返回空对象：不是评分必答项，不拿 other 顶、不判整条失败', () => {
    expect(eventKindOfWeightedScoreAnswer('S1=1 | 说明\nS2=0\nS3=0\nS4=0\nS5=3 | 3 小时前\nsystemic=否\nsensitivity=中\nS1=1'))
      .toEqual({})
    expect(eventKindOfWeightedScoreAnswer('eventKind=made-up | 自造')).toEqual({})
    expect(eventKindOfWeightedScoreAnswer('eventKind=policy | 监管规则落地')).toEqual({
      eventKind: 'policy',
      reason: '监管规则落地'
    })
  })
})
