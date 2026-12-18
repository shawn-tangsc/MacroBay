import { describe, expect, it } from 'vitest'

import { isInternalIdentifier } from './AgentHallCard'

/**
 * 卡面过滤内部规则标识：判据是标识形状（命名空间前缀 / 点分 id / signal 键 / `· #` 拼接），
 * 不写任何具体业务前缀名。
 */
describe('isInternalIdentifier', () => {
  it('filters colon-namespaced internal identifiers regardless of namespace name', () => {
    expect(isInternalIdentifier('run:job-1')).toBe(true)
    expect(isInternalIdentifier('askbot:post-1')).toBe(true)
    expect(isInternalIdentifier('broadcast:edition-1')).toBe(true)
    expect(isInternalIdentifier('trigger:rule-1')).toBe(true)
    expect(isInternalIdentifier('briefing:2026-12-19')).toBe(true)
    expect(isInternalIdentifier('custom-namespace:value')).toBe(true)
  })

  it('filters signal keys, dotted identifiers and concatenated labels', () => {
    expect(isInternalIdentifier('signal.news-sentiment.strong-story')).toBe(true)
    expect(isInternalIdentifier('a.b.c')).toBe(true)
    expect(isInternalIdentifier('topic · #42')).toBe(true)
  })

  it('keeps readable rule names', () => {
    expect(isInternalIdentifier('RSI 超买')).toBe(false)
    expect(isInternalIdentifier('rsi-overbought')).toBe(false)
    expect(isInternalIdentifier('rule_1')).toBe(false)
    expect(isInternalIdentifier('note: this is a sentence')).toBe(false)
  })
})
