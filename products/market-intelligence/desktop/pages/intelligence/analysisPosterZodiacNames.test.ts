import { describe, expect, it } from 'vitest'

import { productText } from '../../shared/i18n/productText'
import {
  analysisPosterModuleBadges, analysisPosterNonModuleBadges, analysisPosterNonModuleKeys
} from './analysisPosterBadges'
import { moduleSignalPolicy } from '../../../contracts/moduleSignal'

/**
 * 干支名（用户 2026-12-02：「我都有了十二生肖的头像，请你加上生肖的名字，比如子鼠解读市场状态，
 * 辰龙解读宏观发布」）。
 *
 * 生肖与来源**一一对应**是 2026-11-30 定下的契约，这一组只钉两件事：
 * ① 干支名表的键集与徽记表**完全一致**（十二枚，缺一红、多一红）；
 * ② 中文十二个干支名逐字对不对——写错一个就红（比如把「巳蛇」写成「己蛇」）。
 */
const zh = productText['zh-CN'].pages.intelligence.portal.analysisWorkspace.triggerOrigin.zodiac
const en = productText['en-US'].pages.intelligence.portal.analysisWorkspace.triggerOrigin.zodiac

/** 十二枚徽记键：九个模块 id ＋ 盘口/重跑/未知。 */
const badgeKeys = [...moduleSignalPolicy.modules, ...analysisPosterNonModuleKeys].sort()

describe('the 干支 names on the badges', () => {
  it('covers exactly the twelve badge keys', () => {
    expect(Object.keys(zh).sort()).toEqual(badgeKeys)
    expect(Object.keys(en).sort()).toEqual(badgeKeys)
  })

  it('names each badge with the earthly-branch name the user gave, character for character', () => {
    expect(zh).toEqual({
      'market-state': '子鼠', 'news-sentiment': '申猴', 'macro-calendar': '辰龙', 'etf-flows': '卯兔',
      'open-interest': '戌狗', capital: '未羊', 'funding-rate': '巳蛇', 'fear-greed': '寅虎',
      'ust-rates': '亥猪', scheduledOpen: '午马', readerRerun: '酉鸡', unknown: '丑牛'
    })
  })

  it('uses the animal alone in English — no transliterated branch name', () => {
    expect(en).toEqual({
      'market-state': 'Rat', 'news-sentiment': 'Monkey', 'macro-calendar': 'Dragon', 'etf-flows': 'Rabbit',
      'open-interest': 'Dog', capital: 'Goat', 'funding-rate': 'Snake', 'fear-greed': 'Tiger',
      'ust-rates': 'Pig', scheduledOpen: 'Horse', readerRerun: 'Rooster', unknown: 'Ox'
    })
    // 英文里不许出现拼音化的地支。
    for (const name of Object.values(en)) expect(['Zi', 'Chou', 'Yin', 'Mao', 'Chen', 'Si', 'Wu', 'Wei', 'Shen', 'You', 'Xu', 'Hai']).not.toContain(name)
  })

  it('keeps every badge with an emoji, so the name never appears without its animal', () => {
    for (const key of badgeKeys as readonly string[]) {
      const badge = (analysisPosterModuleBadges as Record<string, { emoji: string } | undefined>)[key]
        ?? (analysisPosterNonModuleBadges as Record<string, { emoji: string } | undefined>)[key]
      expect(badge?.emoji, key).toBeTruthy()
    }
  })
})
