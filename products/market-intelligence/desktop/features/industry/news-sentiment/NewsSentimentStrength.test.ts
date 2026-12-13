import { describe, expect, it } from 'vitest'

import { productText } from '../../../shared/i18n/productText'
import { NewsSentimentStrength } from './NewsSentimentStrength'

const text = productText['zh-CN'].pages.intelligence.portal.newsSentiment

/**
 * 强度条的口径（用户 2026-12-13）：**低 / 中 / 高 三档退役**，只画 `N/5` 那五个点；
 * 缺席整块不画——不写 0、不写「未知强度」、也不回落成最低档。
 */
describe('NewsSentimentStrength', () => {
  it('有值：只画 N/5，不再出现档位词', () => {
    const label = NewsSentimentStrength({ strength: 4, text })
    expect(label).not.toBeNull()
    const html = JSON.stringify(label)
    expect(html).toContain('4/5')
    expect(html).not.toMatch(/(low|medium|high|低|中|高)/u)
  })

  it('缺席：整块不画', () => {
    expect(NewsSentimentStrength({ strength: undefined, text })).toBeNull()
    expect(NewsSentimentStrength({ strength: Number.NaN, text })).toBeNull()
  })
})
