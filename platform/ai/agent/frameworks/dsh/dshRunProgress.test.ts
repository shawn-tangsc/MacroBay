import { describe, expect, it } from 'vitest'

import { runProgressOf } from './dshRunProgress'

describe('runProgressOf：长推理期间也要能证明这一轮在动', () => {
  it('usage 仍是 bot 正文的字符数；steps/tokens 是独立进展信号', () => {
    expect(runProgressOf({
      texts: [{ text: '答案' }],
      stats: {
        sessionStats: { turns: 1, steps: 2 },
        tokenUsage: { uncachedInputTokens: 100, outputTokens: 20, cacheReadTokens: 0, cacheWriteTokens: 0 }
      }
    })).toEqual({ events: 1, usage: 2, steps: 2, tokens: 120 })
  })

  it('没有 run-stats 时退回只看 bot 正文（老宿主/接口失败不改变原判据）', () => {
    expect(runProgressOf({ texts: [{ text: '答案' }], stats: undefined }))
      .toEqual({ events: 1, usage: 2, steps: 0, tokens: 0 })
  })

  it('run-stats 字段缺失或不是数字时不抛错、按 0 计', () => {
    expect(runProgressOf({
      texts: [],
      stats: { sessionStats: { steps: 'x', turns: null }, tokenUsage: { outputTokens: Number.NaN, cacheReadTokens: 3 } }
    })).toEqual({ events: 0, usage: 0, steps: 0, tokens: 3 })
  })
})
