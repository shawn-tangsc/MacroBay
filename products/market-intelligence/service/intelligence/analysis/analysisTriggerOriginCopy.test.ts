import { describe, expect, it } from 'vitest'

import { productText } from '../../../desktop/shared/i18n/productText'
import { analysisConclusionPushPolicy } from './analysisConclusionPush'

/**
 * 来源名的两份词表必须逐条同字（架构师 2026-12-01）。
 *
 * 服务层与渲染层之间不许互相 import（主进程拿不到渲染层，契约只持形状不持词），所以来源名天然
 * 有两份：推送的 `renderedCopy.titleByCategory` 与渲染层的 `productText.triggerOrigin.category`。
 * 「共用一张表」做不到，硬做就是把渲染层的 i18n 绕掉；能做的是让不一致立刻红。
 *
 * 照 `triggerStatusCopy.test.ts` 的先例：键集相等、中英逐条相等。
 */
const zh = productText['zh-CN'].pages.intelligence.portal.analysisWorkspace.triggerOrigin.category
const en = productText['en-US'].pages.intelligence.portal.analysisWorkspace.triggerOrigin.category

describe('the source name on a push title matches the panel vocabulary', () => {
  it('covers exactly the same eleven categories', () => {
    expect(Object.keys(analysisConclusionPushPolicy.renderedCopy['zh-CN'].titleByCategory).sort())
      .toEqual(Object.keys(zh).sort())
    expect(Object.keys(analysisConclusionPushPolicy.renderedCopy['en-US'].titleByCategory).sort())
      .toEqual(Object.keys(en).sort())
  })

  it('uses the same word for every category, in both languages', () => {
    for (const [category, word] of Object.entries(zh)) {
      expect(analysisConclusionPushPolicy.renderedCopy['zh-CN'].titleByCategory[category as never], category).toBe(word)
    }
    for (const [category, word] of Object.entries(en)) {
      expect(analysisConclusionPushPolicy.renderedCopy['en-US'].titleByCategory[category as never], category).toBe(word)
    }
  })

  it('never titles a push "analysis conclusion" — the source is the title', () => {
    for (const language of ['zh-CN', 'en-US'] as const) {
      const titles = Object.values(analysisConclusionPushPolicy.renderedCopy[language].titleByCategory) as string[]
      expect(titles).not.toContain('分析结论')
      expect(titles).not.toContain('Analysis conclusion')
    }
  })
})
