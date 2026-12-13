import { describe, expect, it } from 'vitest'

import { IMPACT_GRADE_SYSTEM, parseImpactGradeAnswer } from './newsSentimentImpactGradeQuestion'

/** 三字段那一问：一行三段、按 | 切；切不出只丢那一段。 */
describe('GDELT 三字段问答', () => {
  it('标准答案：三段全部解出', () => {
    expect(parseImpactGradeAnswer('magnitude=8 | systemic=是 | sensitivity=高')).toEqual({
      magnitude: 8,
      systemic: true,
      sensitivity: 'high',
      segments: 3
    })
  })

  it('某段切不出只丢那一段，另外两段照留（不判整条失败）', () => {
    expect(parseImpactGradeAnswer('magnitude=7 | systemic= | sensitivity=中')).toEqual({
      magnitude: 7,
      sensitivity: 'medium',
      segments: 3
    })
    expect(parseImpactGradeAnswer('magnitude= | systemic=否 | sensitivity=low')).toEqual({
      systemic: false,
      sensitivity: 'low',
      segments: 3
    })
  })

  it('英文字段名与英文取值也收；越界/非整数当没答', () => {
    expect(parseImpactGradeAnswer('magnitude=9 | systemic=no | sensitivity=HIGH')).toMatchObject({
      magnitude: 9,
      systemic: false,
      sensitivity: 'high'
    })
    expect(parseImpactGradeAnswer('magnitude=11 | systemic=是 | sensitivity=低')).toMatchObject({ systemic: true })
    expect(parseImpactGradeAnswer('magnitude=7.5 | systemic=是 | sensitivity=低')).toMatchObject({ systemic: true })
  })

  it('题面写明一行三段、三字段各判各的、判不出留空', () => {
    expect(IMPACT_GRADE_SYSTEM).toContain('magnitude=1-10 | systemic=是/否 | sensitivity=高/中/低')
    expect(IMPACT_GRADE_SYSTEM).toContain('三条各判各的，互不推导')
    expect(IMPACT_GRADE_SYSTEM).toContain('不要编一个值')
    expect(IMPACT_GRADE_SYSTEM).not.toContain('{}')
  })
})
