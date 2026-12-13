import { describe, expect, it } from 'vitest'

import { magnitudeSystemFor } from './newsSentimentMagnitudePrompt'

/** 量级题面按事件类取锚点与例子（用户 2026-12-13）：空表只给通用兜底，不报错、不猜类。 */
describe('量级题面按事件类取锚点', () => {
  it('事件类缺席 / 表为空 → 只有通用分档，没有按类的三句与例子', () => {
    const absent = magnitudeSystemFor(undefined)
    expect(absent).toContain('magnitude=1-10 | systemic=是/否 | sensitivity=高/中/低')
    expect(absent).toContain('通用')
    expect(absent).not.toContain('按这一类')
    for (const kind of ['policy', 'exploit', 'etf-flow'] as const) {
      expect(magnitudeSystemFor(kind)).not.toContain('按这一类')
    }
  })

  it('题面始终包含三条各判各的与「不要编」的硬话，且用一行三段格式', () => {
    const text = magnitudeSystemFor('exploit')
    expect(text).toContain('三条各判各的，互不推导')
    expect(text).toContain('不要编一个值')
    expect(text).not.toContain('{}')
  })
})
