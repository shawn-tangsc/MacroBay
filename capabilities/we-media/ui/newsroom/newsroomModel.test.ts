import { describe, expect, it } from 'vitest'

import { NEWSROOM_STEPS_BY_FLOW, newsroomFlowOfSchema, showGroupName, stepCountOf, stepOf, stepsOfFlow } from './newsroomModel'

describe('群名显示：只隐藏申猴自己的群（按前缀判定）', () => {
  it('发稿·/写帖·申猴重点舆情 前缀隐藏；巳蛇生成群即使话题含申猴也显示', () => {
    expect(showGroupName('发稿·申猴重点舆情 13:57')).toBe(false)
    expect(showGroupName('写帖·申猴重点舆情 00:24')).toBe(false)
    expect(showGroupName('巳蛇 · 生成帖子 · 申猴 新上榜热点 2 条 11:12:03')).toBe(true)
    expect(showGroupName('发稿·13:44')).toBe(true)
    expect(showGroupName(null)).toBe(false)
    expect(showGroupName('')).toBe(false)
    expect(showGroupName('   ')).toBe(false)
  })
})

describe('§9.60.1 + S1 §54 schema→流程步骤表（不按步名猜新旧）', () => {
  it('schema 5→三棒 3；4→旧 8；3→旧 9；≤2/缺→旧 11；越界表按各自总数', () => {
    expect(newsroomFlowOfSchema(5)).toBe('three-step')
    expect(newsroomFlowOfSchema(6)).toBe('three-step')
    expect(newsroomFlowOfSchema(4)).toBe('legacy-8')
    expect(newsroomFlowOfSchema(3)).toBe('legacy-9')
    expect(newsroomFlowOfSchema(2)).toBe('legacy-11')
    expect(newsroomFlowOfSchema(undefined)).toBe('legacy-11')

    expect(stepCountOf('three-step')).toBe(3)
    expect(stepCountOf('legacy-8')).toBe(8)
    expect(stepCountOf('legacy-9')).toBe(9)
    expect(stepCountOf('legacy-11')).toBe(11)
    expect(stepsOfFlow('three-step').map((step) => `${step.key}:${step.who}`)).toEqual([
      'initial:snake', 'body:mo', 'finalReview:snake'
    ])
    expect(stepsOfFlow('legacy-8').map((step) => `${step.key}:${step.who}`)).toEqual([
      'initial:snake', 'material:cang', 'candidates:mo', 'pickView:snake',
      'kickoff:mo', 'outline:mo', 'body:mo', 'finalReview:snake'
    ])
    expect(stepOf(7, 'legacy-9').key).toBe('title')
    expect(stepOf(7, 'legacy-9').who).toBe('mo')
    expect(stepOf(8, 'legacy-9').key).toBe('finalReview')
    expect(stepOf(8, 'legacy-9').who).toBe('snake')
    expect(stepOf(7, 'legacy-11').key).toBe('title')
    expect(stepOf(8, 'legacy-11').who).toBe('snake')
    expect(stepOf(10, 'legacy-11').key).toBe('reviewTitle')
    expect(NEWSROOM_STEPS_BY_FLOW['three-step']).toHaveLength(3)
  })
})
