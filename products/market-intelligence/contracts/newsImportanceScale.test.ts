import { describe, expect, it } from 'vitest'

import {
  NEWS_IMPORTANCE_CRITERIA,
  NEWS_IMPORTANCE_EXCLUSION,
  NEWS_IMPORTANCE_GATE,
  NEWS_IMPORTANCE_SCALE,
  deservesInterpretation,
  deservesPhonePush
} from './newsImportanceScale'

/**
 * 重要性 = 新闻重量（用户 2026-12-09 纠正）。
 * 它是一级闸：决定值不值得给申猴解读、后续值不值得交给巳蛇发帖；市场影响是另一个维度。
 */
describe('新闻重要性（权重）定义', () => {
  it('lets a heavyweight non-crypto story score high while market impact stays false', () => {
    // 某国重大政策：与加密无关，但重量够 → 重要性 4、市场影响「否」。
    const importance = 4
    const marketImpact = false
    expect(deservesInterpretation(importance)).toBe(true)
    // 够重但没动市场：不进手机（手机只给「够重 + 动了市场」）。
    expect(deservesPhonePush(importance, marketImpact)).toBe(false)
    expect(deservesPhonePush(5, false)).toBe(false)
  })

  it('keeps a small-coin blowup low on importance even when it moves a market', () => {
    const smallCoin = 2
    expect(deservesInterpretation(smallCoin)).toBe(false)
    // 市场影响可以为「是」——两个维度互不干涉。
    expect(deservesPhonePush(smallCoin, true)).toBe(false)
  })

  it('pins the two gate values so a silent change is red', () => {
    expect(NEWS_IMPORTANCE_GATE).toEqual({ interpretAt: 3, pushAt: 4 })
    expect(deservesInterpretation(3)).toBe(true)
    expect(deservesInterpretation(2)).toBe(false)
    expect(deservesPhonePush(4, true)).toBe(true)
    expect(deservesPhonePush(3, true)).toBe(false)
  })

  it('keeps "does it affect BTC/ETH" out of this question', () => {
    // 这句必须留在题面里：把它删掉，重要性又会退化成「对加密的影响范围」。
    expect(NEWS_IMPORTANCE_EXCLUSION).toContain('市场影响')
    expect(NEWS_IMPORTANCE_EXCLUSION).toContain('另一个维度')
    expect(Object.keys(NEWS_IMPORTANCE_SCALE)).toHaveLength(5)
    expect(NEWS_IMPORTANCE_CRITERIA.join('|')).toContain('罕见程度')
  })
})
