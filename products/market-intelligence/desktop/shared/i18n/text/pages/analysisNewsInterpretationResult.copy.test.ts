import { describe, expect, it } from 'vitest'

import { analysisNewsInterpretationResultText } from '@capabilities/intelligence/browser'

const sentences = (table: unknown): string[] => {
  const out: string[] = []
  const walk = (value: unknown): void => {
    if (typeof value === 'string') { out.push(value); return }
    if (value === null || typeof value !== 'object') return
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      if (key === 'sentence') { if (typeof child === 'string') out.push(child); continue }
      walk(child)
    }
  }
  walk(table)
  return out
}

describe('原文没取到：读者话里不许有内部词', () => {
  it('renders the human sentence without internal vocabulary', () => {
    const zh = sentences(analysisNewsInterpretationResultText['zh-CN'])
    const en = sentences(analysisNewsInterpretationResultText['en-US'])
    expect(zh).toContain('这条新闻的原文没取到，暂时没法解读它')
    for (const sentence of [...zh, ...en]) {
      for (const word of ['引用', '证据', 'insufficient', 'evidence reference']) expect(sentence).not.toContain(word)
    }
  })
})
