import { describe, expect, it } from 'vitest'

import { productText } from '../../../desktop/shared/i18n/productText'
import { analysisConclusionPushPolicy } from '../../../notifications/analysisConclusionPush'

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

/**
 * 有来源分类、但**永远不会有推送标题**的那几档，逐条具名。
 *
 * 例外必须具名并有理由：这是一张「少了一条也算对」的白名单，没有理由就成了「四份词表差多少都行」。
 * 日历播报的标题归它自己那份常量（`calendarBroadcastBadge`，用户 2026-12-04）——那条播报不是分析
 * 运行，不进结论推送，所以它没有推送标题是**对的**，不是漏了一张表。
 */
const NEVER_PUSHED = [
  { category: 'calendarBroadcast', reason: '播报不是分析运行，标题归播报自己的常量，不进结论推送' }
] as const
const neverPushed = NEVER_PUSHED.map((entry) => entry.category as string)

describe('the source name on a push title matches the panel vocabulary', () => {
  it('covers exactly the same categories, minus the ones that never push', () => {
    // 渲染层有的、推送表没有的，只能是上面那几条具名例外；其余一条不许差。
    expect(Object.keys(analysisConclusionPushPolicy.renderedCopy['zh-CN'].titleByCategory).sort())
      .toEqual(Object.keys(zh).filter((category) => !neverPushed.includes(category)).sort())
    expect(Object.keys(analysisConclusionPushPolicy.renderedCopy['en-US'].titleByCategory).sort())
      .toEqual(Object.keys(en).filter((category) => !neverPushed.includes(category)).sort())
  })

  it('makes every "never pushed" exception say why', () => {
    for (const entry of NEVER_PUSHED) {
      expect(entry.reason.trim().length, `${entry.category} needs a reason`).toBeGreaterThan(8)
      // 例外必须真的存在：两语词表里都有它，却不是靠删词表来「对得上」。
      expect(Object.hasOwn(zh, entry.category), `${entry.category} missing in zh-CN`).toBe(true)
      expect(Object.hasOwn(analysisConclusionPushPolicy.renderedCopy['zh-CN'].titleByCategory, entry.category)).toBe(false)
    }
  })

  it('uses the same word for every category, in both languages', () => {
    for (const [category, word] of Object.entries(zh)) {
      if (neverPushed.includes(category)) continue
      expect(analysisConclusionPushPolicy.renderedCopy['zh-CN'].titleByCategory[category as never], category).toBe(word)
    }
    for (const [category, word] of Object.entries(en)) {
      if (neverPushed.includes(category)) continue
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
