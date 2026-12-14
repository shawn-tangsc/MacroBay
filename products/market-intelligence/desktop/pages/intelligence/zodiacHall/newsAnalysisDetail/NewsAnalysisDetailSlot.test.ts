import { describe, expect, it } from 'vitest'

import { newsInterpretationTemplateText } from '../../../../../contracts/newsInterpretationTemplateText'
import { newsAnalysisDetailTextOf } from './NewsAnalysisDetailSlot'

/**
 * 「发生了什么」这块与推送同一份来源（用户 2026-12-14：读者拿推送的段标题去详情里找，找不到）。
 * 判据：详情解析出的标题**等于** contract 里那一段的标题，两语都相等——谁另写一份字面量即红。
 */
describe('详情区块标题与推送同源', () => {
  for (const language of ['zh-CN', 'en-US'] as const) {
    it(`「发生了什么」= contract 段标题 — ${language}`, () => {
      const text = newsAnalysisDetailTextOf((key) => key, language)
      expect(text.what).toBe(newsInterpretationTemplateText.sectionTitles[language].what)
    })
  }
})
