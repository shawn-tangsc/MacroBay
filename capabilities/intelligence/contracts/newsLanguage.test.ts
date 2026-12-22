import { describe, expect, it } from 'vitest'

import { NEWS_LANGUAGES, toNewsLanguage } from './newsLanguage'

describe('news language mapping', () => {
  // 语言联合与平台的同步由编译期保证：`toNewsLanguage` 以 `AnalysisProseLanguage` 做穷尽 switch，
  // 平台语言集合一变，装配处即编译红；能力包不得引 `@platform/settings`（G14），这里只测映射本身。
  it('keeps both capability languages and maps each to itself', () => {
    expect([...NEWS_LANGUAGES]).toEqual(['zh-CN', 'en-US'])
    for (const language of NEWS_LANGUAGES) expect(toNewsLanguage(language)).toBe(language)
  })
})
