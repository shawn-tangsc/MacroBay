import { describe, expect, it } from 'vitest'

import { runProgressOf } from './dshRunProgress'

describe('runProgressOf：长推理期间也要能证明这一轮在动', () => {
  it('把 bot 正文、steps/turns 与 token 用量合成为单调进度', () => {
    expect(runProgressOf({
      texts: [{ text: '答案' }],
      stats: {
        sessionStats: { turns: 1, steps: 2 },
        tokenUsage: { uncachedInputTokens: 100, outputTokens: 20, cacheReadTokens: 0, cacheWriteTokens: 0 }
      }
    })).toEqual({ events: 4, usage: 122 })
  })

  it('没有 run-stats 时退回只看 bot 正文（老宿主/接口失败不改变原判据）', () => {
    expect(runProgressOf({ texts: [{ text: '答案' }], stats: undefined })).toEqual({ events: 1, usage: 2 })
  })

  it('run-stats 字段缺失或不是数字时不抛错、按 0 计', () => {
    expect(runProgressOf({
      texts: [],
      stats: { sessionStats: { steps: 'x', turns: null }, tokenUsage: { outputTokens: Number.NaN, cacheReadTokens: 3 } }
    })).toEqual({ events: 0, usage: 3 })
  })
})
