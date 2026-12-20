import { describe, expect, it } from 'vitest'

import { analysisOutputShapeSections } from '@capabilities/briefing/browser'
import { analysisPromptSchemaExample } from '@platform/ai/analysis-run/prompt/outputLanguage'
import { marketAnalysisValidationPolicy } from '../analysis-runtime/analysisConstants'

/**
 * 读者看到的「这一块要求哪些键」必须与提示词给模型的那份示例逐字一致。
 *
 * 两份写法（示例给值、表给键名）各有用途，但它们一旦漂移，失败详情就会告诉读者一个
 * 模型从来没被要求过的键——那比不说更糟。所以这里做集合对账：表里的每个键都在示例里，
 * 示例里也没有表外的键。
 */
describe('段落键表与提示词示例对账', () => {
  const example = analysisPromptSchemaExample(marketAnalysisValidationPolicy) as Record<string, unknown>

  it.each(Object.entries(analysisOutputShapeSections))('%s', (section, requiredKeys) => {
    const value = example[section]
    // `conclusion` 是对象；其余块是「数组里每一项同形」。纯文本数组没有字段名可对。
    if (!Array.isArray(value) && value !== null && typeof value === 'object') {
      expect([...requiredKeys].sort()).toEqual(Object.keys(value as Record<string, unknown>).sort())
      return
    }
    if (!Array.isArray(value) || typeof value[0] === 'string') {
      expect(requiredKeys).toEqual([])
      return
    }
    const item = value[0]
    expect(item !== null && typeof item === 'object').toBe(true)
    const promptKeys = Object.keys(item as Record<string, unknown>).sort()
    expect([...requiredKeys].sort()).toEqual(promptKeys)
  })
})
