import { describe, expect, it } from 'vitest'

import type { PostNewsMaterialView } from '../contracts/newsPort'
import { judgementTextOf } from './postGenerationJudgement'

function material(confirmation?: string): PostNewsMaterialView {
  return {
    text: confirmation === undefined ? {} : { confirmation },
    lists: {},
    numbers: {},
    booleans: {},
    failed: []
  }
}

describe('申猴判读的确认状态行（E1，2026-12-24）', () => {
  it('official → 已确认（官方原文/官方账号发布），保留原值', () => {
    const text = judgementTextOf(material('official'))
    expect(text).toContain('确认状态：已确认（官方原文/官方账号发布）（official）')
  })

  it('multi-source → 已确认（两个及以上互相独立来源报道），保留原值', () => {
    const text = judgementTextOf(material('multi-source'))
    expect(text).toContain('确认状态：已确认（两个及以上互相独立来源报道）（multi-source）')
  })

  it('rumor → 未确认（单一来源、匿名信源或未经证实），保留原值', () => {
    const text = judgementTextOf(material('rumor'))
    expect(text).toContain('确认状态：未确认（单一来源、匿名信源或未经证实）（rumor）')
  })

  it('缺失或空 → 未记录（不写成已确认，也不写成未确认）', () => {
    for (const value of [undefined, '', '  ']) {
      const text = judgementTextOf(material(value))
      expect(text).toContain('确认状态：未记录')
      expect(text).not.toContain('已确认')
      expect(text).not.toContain('未确认')
    }
  })

  it('未知原值照实显示，不猜成已确认或未确认', () => {
    const text = judgementTextOf(material('corroborated'))
    expect(text).toContain('确认状态：未识别（原值 corroborated）')
    expect(text).not.toContain('已确认')
    expect(text).not.toContain('未确认')
  })
})
