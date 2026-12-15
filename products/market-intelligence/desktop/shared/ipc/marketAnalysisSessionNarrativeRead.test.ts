import { describe, expect, it } from 'vitest'

import { readSessionNarrative } from './marketAnalysisSessionNarrativeRead'

/**
 * 四段人话里方向那一格的读取（2026-12-15）：
 *
 * 题面与共用渲染契约都是五词闭集，记录层也按五个词落。读侧只认三个词时，
 * 「暂不判断」「信号冲突」在**写入后读回**这一步被悄悄丢掉——写进去了、界面上没有，
 * 比不写更坏：看起来像这一跑没给方向。
 */
const fourSections = {
  previous: '过去 8 小时 BTC 涨 0.31%。',
  judgement: '杠杆在加仓。',
  expectation: '偏震荡，等确认。',
  plan: '等回踩确认再分批。'
}

describe('四段的方向词读回五个档', () => {
  it('keeps 暂不判断 and 信号冲突 instead of dropping them', () => {
    for (const direction of ['暂不判断', '信号冲突'] as const) {
      expect(readSessionNarrative({ ...fourSections, direction })?.direction).toBe(direction)
    }
  })

  it('still reads the three directional words and drops a value outside the set', () => {
    for (const direction of ['偏多', '偏空', '震荡'] as const) {
      expect(readSessionNarrative({ ...fourSections, direction })?.direction).toBe(direction)
    }
    expect(readSessionNarrative({ ...fourSections, direction: '看涨' })?.direction).toBeUndefined()
  })
})
