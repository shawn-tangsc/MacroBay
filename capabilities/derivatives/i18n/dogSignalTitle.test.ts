import { describe, expect, it } from 'vitest'

import { analysisConclusionPushBadges } from '@capabilities/briefing'

import { dogSignalBadgePrefix, dogSignalTitle, withDogSignalBadge } from './dogSignalTitle'

/**
 * 戌狗信号通知标题徽记与分析结论推送同一份（跨层不 import，用对拍守卫）：
 * 中文 `🐶 戌狗 · `、英文 `🐶 Dog · `，放在标题最前。
 */
describe('dog signal notification title badge', () => {
  it('matches the analysis conclusion push badge for the dog roles', () => {
    const badge = analysisConclusionPushBadges['open-interest']
    expect(analysisConclusionPushBadges['funding-rate']).toEqual(badge)
    expect(dogSignalBadgePrefix['zh-CN']).toBe(`${badge.emoji} ${badge.zodiac['zh-CN']} · `)
    expect(dogSignalBadgePrefix['en-US']).toBe(`${badge.emoji} ${badge.zodiac['en-US']} · `)
    expect(dogSignalBadgePrefix['zh-CN']).toBe('🐶 戌狗 · ')
    expect(dogSignalBadgePrefix['en-US']).toBe('🐶 Dog · ')
  })

  it('puts the badge in front of the original title, keeping the rest', () => {
    expect(dogSignalTitle('zh-CN', '确认 / 记录｜ETH 资金费率转正')).toBe('🐶 戌狗 · 确认 / 记录｜ETH 资金费率转正')
    expect(dogSignalTitle('en-US', 'Confirmed / recorded · ETH funding turned negative'))
      .toBe('🐶 Dog · Confirmed / recorded · ETH funding turned negative')
    expect(dogSignalTitle('zh-CN', 'ETH 永续 · 临近强平带')).toBe('🐶 戌狗 · ETH 永续 · 临近强平带')
    expect(dogSignalTitle('en-US', 'ETH perpetual · near liquidation band')).toBe('🐶 Dog · ETH perpetual · near liquidation band')
  })

  it('changes only the title; body and reason stay untouched', () => {
    const before = {
      'zh-CN': { title: 'ETH 永续 · 新多进场', body: '正文', reason: '理由' },
      'en-US': { title: 'ETH perpetual · new longs', body: 'body', reason: 'reason' }
    }
    const after = withDogSignalBadge(before)
    expect(after['zh-CN']).toEqual({ title: '🐶 戌狗 · ETH 永续 · 新多进场', body: '正文', reason: '理由' })
    expect(after['en-US']).toEqual({ title: '🐶 Dog · ETH perpetual · new longs', body: 'body', reason: 'reason' })
  })
})
