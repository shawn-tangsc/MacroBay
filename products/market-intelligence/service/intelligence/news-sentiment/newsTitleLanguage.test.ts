import { describe, expect, it } from 'vitest'

import { isUsableChineseTitle, usableTranslatedTitle } from './newsTitleLanguage'

describe('newsTitleLanguage：译文标题的唯一判据', () => {
  it('只有语言与本期一致、且译文不等于原文才用译文', () => {
    const item = { displayTitle: '中文标题', titleLocale: 'zh-CN', title: 'English title' }
    expect(usableTranslatedTitle(item, 'zh-CN')).toBe('中文标题')
    // 英文界面必须回落原文：这正是界面设计 2026-12-07 不签的那一条。
    expect(usableTranslatedTitle(item, 'en-US')).toBeUndefined()
    expect(usableTranslatedTitle({ displayTitle: 'Same', titleLocale: 'zh-CN', title: 'Same' }, 'zh-CN')).toBeUndefined()
    expect(usableTranslatedTitle({ title: 'English title' }, 'zh-CN')).toBeUndefined()
  })

  it('长译文的数据侧兜底：>90 字或超原题 2 倍都算没有译文', () => {
    expect(isUsableChineseTitle('A short English title', '中'.repeat(91))).toBe(false)
    expect(isUsableChineseTitle('abcdefghij', '中'.repeat(21))).toBe(false)
    expect(isUsableChineseTitle('abcdefghij', '中'.repeat(20))).toBe(true)
    expect(isUsableChineseTitle('A'.repeat(50), '中'.repeat(90))).toBe(true)
    expect(isUsableChineseTitle('A'.repeat(50), '中'.repeat(91))).toBe(false)
  })
})
