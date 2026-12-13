import { describe, expect, it } from 'vitest'

import { productText } from '../../../shared/i18n/productText'
import { strengthLabel } from './NewsSentimentStrength'

const text = productText['zh-CN'].pages.intelligence.portal.newsSentiment

/**
 * 强度这一格的下限口径：**缺席就整块不画**。
 *
 * 量级口径换成 GDELT 三字段后，`strength` 这一位不再由评分写。把「这次没问这一问」画成
 * 「低」，读者看到的是一条被打了差评的新闻——那是第二个事实，不是缺省值。
 */
describe('strengthLabel', () => {
  it('翻成读者看得见的档位词（与卡片、推送同一套）', () => {
    expect(strengthLabel(text, 5)).toBe(text.drawer.detail.strengthLevels.strong)
    expect(strengthLabel(text, 3)).toBe(text.drawer.detail.strengthLevels.medium)
    expect(strengthLabel(text, 1)).toBe(text.drawer.detail.strengthLevels.weak)
  })

  it('缺席返回 undefined，不回落到最低档', () => {
    expect(strengthLabel(text, undefined)).toBeUndefined()
    expect(strengthLabel(text, Number.NaN)).toBeUndefined()
  })
})
