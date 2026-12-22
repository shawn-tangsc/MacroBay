import { describe, expect, it } from 'vitest'

import { newsInterpretationTemplateText } from '@capabilities/intelligence/browser'
import { newsAnalysisDetailTextOf } from '@capabilities/intelligence/ui'
import { newsAnalysisDetailDataOf } from './NewsAnalysisDetailSlot'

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

/**
 * 槽位白名单曾经漏掉 `extracted`：「这条新闻拆出了什么」在殿详情与黑市详情都画不出来。
 * 判据：投影给了就原样出现在界面数据里（不是只看源码里有这几个字）；投影没给就不造键。
 */
describe('extracted 白名单透传', () => {
  it('投影里的 extracted 原样进界面数据', () => {
    const extracted = { eventKind: 'ETF 资金流', entities: ['ETH', 'FETH'], quotes: ['净流出扩大'] }
    const data = newsAnalysisDetailDataOf({ newsAnalysisDetail: { extracted } })
    expect(data?.extracted).toEqual(extracted)
  })

  it('投影没给 extracted 时界面数据不带这个键（不补空对象）', () => {
    const data = newsAnalysisDetailDataOf({ newsAnalysisDetail: { audienceText: '做市商' } })
    expect(data).not.toBeUndefined()
    expect(data).not.toHaveProperty('extracted')
  })
})
