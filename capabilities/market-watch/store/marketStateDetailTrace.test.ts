import { describe, expect, it } from 'vitest'

import { marketStateJudgedOf, marketStateTraceOf } from '@capabilities/market-watch'
import { MARKET_STATE_STEP_IDS, marketStateStepIdOf } from '@capabilities/market-watch/browser'

/**
 * 八步逐问答案与显式判读状态（2026-12-15，盘中详情页原型 v2）。
 *
 * 这两项是**记录层刚落的新字段**：`sessionTrace: {questionId, text}[]` 与 `judged: {state, reasonCode?}`。
 * 这里钉三件：按步骤 id 收（不是调用序号）、八步缺一步就整块不给、判读状态缺字段就是没有（不拿方向猜）。
 */
const step = (questionId: string, text: string) => ({ questionId, text })

const FULL = [
  step('move', 'BTC 在领涨。'),
  step('nature', '四条同向，够共振。'),
  step('sync', '走风险偏好那条路。'),
  step('watch', '美元 1 小时转正并站住 2 小时。'),
  step('chip', '方向：偏多。'),
  step('conclusion', '过去三天是风险偏好环境。'),
  step('plan', '建议：等回踩。避免：追第一根。'),
  step('report', '把上面七步收成一篇报道。')
]

describe('八步逐问答案', () => {
  it('按步骤 id 排成八步固定顺序，chip/plan 分别落到方向与动作', () => {
    const steps = marketStateTraceOf({ sessionTrace: FULL })
    expect(steps?.map(entry => entry.questionId)).toEqual([...MARKET_STATE_STEP_IDS])
    expect(steps?.[4]?.text).toContain('偏多')
    expect(steps?.[6]?.text).toContain('回踩')
    expect(marketStateStepIdOf('chip')).toBe('direction')
    expect(marketStateStepIdOf('plan')).toBe('action')
  })

  it('八步缺任何一步就整块不给——不画「这一步没记录」', () => {
    // 红证就是这条：去掉任意一步，八步那块必须消失，而不是留一行空。
    for (const missingId of MARKET_STATE_STEP_IDS) {
      const partial = FULL.filter(entry => marketStateStepIdOf(entry.questionId) !== missingId)
      expect(marketStateTraceOf({ sessionTrace: partial }), missingId).toBeUndefined()
    }
  })

  it('不认识的步骤 id 直接丢；同一步出现两次取最后一条（重试后那条才是结论）', () => {
    const steps = marketStateTraceOf({
      sessionTrace: [...FULL, step('nope', '不属于八步'), step('watch', '改后的作废条件。')]
    })
    expect(steps).toHaveLength(8)
    expect(steps?.[3]?.text).toBe('改后的作废条件。')
  })

  it('没有 sessionTrace 字段就是没有：不拿 io 调用序号凑一份', () => {
    expect(marketStateTraceOf({})).toBeUndefined()
    expect(marketStateTraceOf(undefined)).toBeUndefined()
  })
})

describe('显式判读状态', () => {
  it('只认闭集两档，判不出可以带原因码', () => {
    expect(marketStateJudgedOf({ judged: { state: 'judged' } })).toEqual({ state: 'judged' })
    expect(marketStateJudgedOf({ judged: { state: 'undecided', reasonCode: 'legs-missing' } }))
      .toEqual({ state: 'undecided', reasonCode: 'legs-missing' })
    // 越档的值不是「暂不判断」，是不认识：整个字段不给。
    expect(marketStateJudgedOf({ judged: { state: 'maybe' } })).toBeUndefined()
  })

  it('不拿方向去猜：方向是偏空、但没有判读状态字段时，这一项就是没有', () => {
    // 2026-12-14 真机：正文写「判不出」，direction 却是 bearish。反过来说，有方向也不等于有判断。
    const payload = { conclusion: { direction: 'bearish' }, sessionTrace: FULL }
    expect(marketStateJudgedOf(payload)).toBeUndefined()
  })
})
