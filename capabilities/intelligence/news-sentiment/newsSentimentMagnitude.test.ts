import { describe, expect, it } from 'vitest'

import {
  NEWS_GATE_THRESHOLDS,
  deservesPush,
  entersList,
  isCompleteImpactGrade,
  isDeepReviewCandidate,
  magnitudeOfScore,
  scoreOf,
  scoreOfChecklist,
  shouldAskDeepRead,
  synthesizeMagnitudeOf
} from './newsSentimentMagnitude'

/**
 * 量级清单（用户 2026-12-15 拍 B）：四项各 0–3 → 代码加总 → 折 1–10。
 * 闸门阈值单位是**清单总分 score**（0–39），`magnitude` 只作展示。
 */
describe('量级清单与闸门', () => {
  it('加总与折算：全 0 → 1 分；满分 39 → 10；26 分 → 7（Velocity 那条）', () => {
    expect(synthesizeMagnitudeOf({ s1: 0, s2: 0, s3: 0, s4: 0, s5: 0 })).toEqual({ score: 0, magnitude: 1 })
    expect(synthesizeMagnitudeOf({ s1: 3, s2: 3, s3: 3, s4: 3, s5: 3 })).toEqual({ score: 39, magnitude: 10 })
    // Velocity/Drift：S1=3（2.95 亿 ≥1 亿）、S2=2、S3=1、S4=1、S5=2（约 8 小时）→ 26 → 7
    expect(synthesizeMagnitudeOf({ s1: 3, s2: 2, s3: 1, s4: 1, s5: 2 })).toEqual({ score: 26, magnitude: 7 })
    // 权重 4/2/2/2/3：规模是骨架、时效单独一项
    expect(scoreOfChecklist({ s1: 3, s2: 0, s3: 0, s4: 0, s5: 0 })).toBe(12)
    // 2×3 + 2×3 + 2×3 + 3×3 = 27
    expect(scoreOfChecklist({ s1: 0, s2: 3, s3: 3, s4: 3, s5: 3 })).toBe(27)
    // S5 三档各算一遍（3 分/2 分/1 分）
    expect(scoreOfChecklist({ s1: 0, s2: 0, s3: 0, s4: 0, s5: 3 })).toBe(9)
    expect(scoreOfChecklist({ s1: 0, s2: 0, s3: 0, s4: 0, s5: 2 })).toBe(6)
    expect(scoreOfChecklist({ s1: 0, s2: 0, s3: 0, s4: 0, s5: 1 })).toBe(3)
    expect(magnitudeOfScore(12)).toBe(4)
    expect(magnitudeOfScore(24)).toBe(7)
    expect(magnitudeOfScore(33)).toBe(9)
  })

  it('缺任一项就不算分数（不拿 0 顶）', () => {
    expect(scoreOfChecklist({ s1: 3, s2: 3, s3: 3, s4: 3 })).toBeUndefined()
    expect(synthesizeMagnitudeOf({ s1: 3, s2: 3, s3: 3, s4: 3 })).toBeUndefined()
    expect(scoreOfChecklist({ s1: 4, s2: 0, s3: 0, s4: 0, s5: 0 })).toBeUndefined()
  })

  it('记录里优先按清单现算，其次用存的 score；不从 magnitude 反推', () => {
    expect(scoreOf({ s1: 3, s2: 0, s3: 0, s4: 0, s5: 0 })).toBe(12)
    expect(scoreOf({ score: 20 })).toBe(20)
    // 只有展示档、没有清单也没有分数 → 不知道（旧行）
    expect(scoreOf({ magnitude: 8 })).toBeUndefined()
  })

  it('三个字段各留；缺一项不算分级完整', () => {
    expect(isCompleteImpactGrade({ s1: 3, s2: 2, s3: 1, s4: 0, s5: 2, systemic: true, sensitivity: 'medium' })).toBe(true)
    expect(isCompleteImpactGrade({ s1: 3, s2: 2, s3: 1, s4: 0, s5: 2, sensitivity: 'high' })).toBe(false)
    expect(isCompleteImpactGrade({ s1: 3, s2: 2, s3: 1, s4: 0, s5: 2, systemic: true })).toBe(false)
  })

  it('进列表：score ≥ 8', () => {
    expect(entersList({ score: 7 })).toBe(false)
    expect(entersList({ score: 8 })).toBe(true)
  })

  it('推手机：score ≥ 24 且 sensitivity 为高或中（缺一不推）', () => {
    expect(deservesPush({ score: 24, sensitivity: 'high' })).toBe(true)
    expect(deservesPush({ score: 24, sensitivity: 'medium' })).toBe(true)
    expect(deservesPush({ score: 24, sensitivity: 'low' })).toBe(false)
    expect(deservesPush({ score: 23, sensitivity: 'high' })).toBe(false)
  })

  it('转深评候选：score ≥ 33', () => {
    expect(isDeepReviewCandidate({ score: 32 })).toBe(false)
    expect(isDeepReviewCandidate({ score: 33, sensitivity: 'low' })).toBe(true)
  })

  it('深读问只在展示档 4–6 问一次', () => {
    // 12 → 4 档、24 → 7 档、3 → 2 档
    expect(shouldAskDeepRead({ score: 12 })).toBe(true)
    expect(shouldAskDeepRead({ score: 24 })).toBe(false)
    expect(shouldAskDeepRead({ score: 3 })).toBe(false)
    expect(shouldAskDeepRead({})).toBe(false)
  })

  it('阈值只在这一处：8 / 24 / 33，单位是清单总分（改数字即红）', () => {
    expect(NEWS_GATE_THRESHOLDS).toEqual({ entersList: 8, deservesPush: 24, pushSensitivities: ['high', 'medium'], deepReviewCandidate: 33 })
  })
})
