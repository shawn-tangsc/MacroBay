import { describe, expect, it } from 'vitest'

import {
  NEWS_GATE_THRESHOLDS,
  deservesPush,
  entersList,
  isCompleteImpactGrade,
  isDeepReviewCandidate,
  shouldAskDeepRead
} from './newsSentimentMagnitude'

/** GDELT 原值三字段（用户 2026-12-12）：各存各的，闸门只引用、不改造。 */
describe('GDELT 三字段与闸门', () => {
  it('三个字段各留；缺一项不算分级完整（缺了是不知道，不是不够格）', () => {
    expect(isCompleteImpactGrade({ magnitude: 8, systemic: true, sensitivity: 'medium' })).toBe(true)
    expect(isCompleteImpactGrade({ magnitude: 8, sensitivity: 'high' })).toBe(false)
    expect(isCompleteImpactGrade({ systemic: true, sensitivity: 'high' })).toBe(false)
    expect(isCompleteImpactGrade({ magnitude: 11, systemic: true, sensitivity: 'high' })).toBe(false)
  })

  it('进列表：magnitude ≥ 3', () => {
    expect(entersList({ magnitude: 2, systemic: false, sensitivity: 'low' })).toBe(false)
    expect(entersList({ magnitude: 3, systemic: false, sensitivity: 'low' })).toBe(true)
  })

  it('推手机：magnitude ≥ 7 且 sensitivity = high（缺一不推）', () => {
    expect(deservesPush({ magnitude: 7, systemic: true, sensitivity: 'high' })).toBe(true)
    expect(deservesPush({ magnitude: 7, systemic: true, sensitivity: 'medium' })).toBe(false)
    expect(deservesPush({ magnitude: 6, systemic: true, sensitivity: 'high' })).toBe(false)
  })

  it('转深评候选：magnitude ≥ 9', () => {
    expect(isDeepReviewCandidate({ magnitude: 8, systemic: true, sensitivity: 'high' })).toBe(false)
    expect(isDeepReviewCandidate({ magnitude: 9, systemic: true, sensitivity: 'low' })).toBe(true)
  })

  it('深读问只在 4–6 问一次：7+ 直接升、3 及以下不问', () => {
    for (const magnitude of [4, 5, 6]) expect(shouldAskDeepRead({ magnitude })).toBe(true)
    for (const magnitude of [1, 2, 3, 7, 8, 9, 10]) expect(shouldAskDeepRead({ magnitude })).toBe(false)
    expect(shouldAskDeepRead({})).toBe(false)
  })

  it('阈值只在这一处：3 / 7 / 9（改数字即红）', () => {
    expect(NEWS_GATE_THRESHOLDS).toEqual({ entersList: 3, deservesPush: 7, deepReviewCandidate: 9 })
  })
})
