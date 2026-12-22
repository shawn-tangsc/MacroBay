import { describe, expect, it } from 'vitest'

import { resolveMacroResearchText } from './tables'

describe('macro-research 设置文案', () => {
  it('两语键集相等，查不到的键原样返回不冒充句子', () => {
    const zh = resolveMacroResearchText('zh-CN', 'settings.intelligenceSources.coreIndicators.title')
    const en = resolveMacroResearchText('en-US', 'settings.intelligenceSources.coreIndicators.title')
    expect(zh).toBe('核心指标')
    expect(en).toBe('Core indicators')
    expect(resolveMacroResearchText('zh-CN', 'macroResearch.unknown.key')).toBe('macroResearch.unknown.key')
  })

  it('插值参数与共享行组件的旧键名一致', () => {
    expect(resolveMacroResearchText('zh-CN', 'settings.intelligenceSources.collectionPolicy.durationHours', { count: 2 }))
      .toBe('2 小时')
    expect(resolveMacroResearchText('en-US', 'settings.intelligenceSources.cellEnabled.disable', { cell: '利率' }))
      .toBe('Stop reading the 利率 cell')
  })
})
