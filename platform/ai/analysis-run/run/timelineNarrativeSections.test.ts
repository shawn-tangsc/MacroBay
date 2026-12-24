import { describe, expect, it } from 'vitest'

import { narrativeSectionsOf } from './timelineNarrativeSections'

describe('时间轴/推送正文段：按 sessionNarrative 实际段键取', () => {
  it('单段 report 只给出这一段', () => {
    const narrative = narrativeSectionsOf({
      sessionNarrative: { report: '别追多，有多单的降杠杆。', kind: 'positioning' }
    })
    expect(narrative).toEqual({ narrativeSections: ['别追多，有多单的降杠杆。'] })
  })

  it('旧四段按原顺序四段；空段跳过；无 narrative 返回空对象', () => {
    expect(narrativeSectionsOf({
      sessionNarrative: { previous: '一。', judgement: '二。', expectation: '', plan: '四。', confidence: '中' }
    })).toEqual({ narrativeSections: ['一。', '二。', '四。'], narrativeConfidence: '中' })
    expect(narrativeSectionsOf(undefined)).toEqual({})
    expect(narrativeSectionsOf({})).toEqual({})
  })
})
