import { describe, expect, it } from 'vitest'

import { productText } from '../../shared/i18n/productText'
import {
  analysisPosterModuleBadges, analysisPosterNonModuleBadges, analysisPosterNonModuleKeys
} from './analysisPosterBadges'
import { moduleSignalPolicy } from '../../../contracts/moduleSignal'
import { calendarBroadcastBadge } from '../../../service/intelligence/macro-calendar/calendarEventReminderCopy'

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

describe('the calendar broadcast badge (one value, three places)', () => {
  // 播报的徽记有两个消费面：手机上那条通知（播报线自己的常量）与殿上那一行（这张表／文案表）。
  // 两处各持一份是可以的（跨进程），**数值必须逐字相等**——一边改一边不改就是两个丑牛。
  const category = productText['zh-CN'].pages.intelligence.portal.analysisWorkspace.triggerOrigin.category
  const categoryEn = productText['en-US'].pages.intelligence.portal.analysisWorkspace.triggerOrigin.category

  it('agrees with the broadcast copy on emoji, stem-branch name and source name', () => {
    expect(analysisPosterNonModuleBadges.calendarBroadcast.emoji).toBe(calendarBroadcastBadge.emoji)
    expect(zh.calendarBroadcast).toBe(calendarBroadcastBadge['zh-CN'].stem)
    expect(en.calendarBroadcast).toBe(calendarBroadcastBadge['en-US'].stem)
    expect(category.calendarBroadcast).toBe(calendarBroadcastBadge['zh-CN'].source)
    expect(categoryEn.calendarBroadcast).toBe(calendarBroadcastBadge['en-US'].source)
    expect(calendarBroadcastBadge['zh-CN'].stem).toBe('丑牛')
  })
})

describe('the 干支 names on the badges', () => {
  it('covers exactly the twelve badge keys', () => {
    expect(Object.keys(zh).sort()).toEqual(badgeKeys)
    expect(Object.keys(en).sort()).toEqual(badgeKeys)
  })

  it('names each badge with the earthly-branch name the user gave, character for character', () => {
    expect(zh).toEqual({
      'market-state': '子鼠', 'news-sentiment': '申猴', 'macro-calendar': '丑牛', 'etf-flows': '未羊',
      'open-interest': '戌狗', capital: '未羊', 'funding-rate': '戌狗', 'fear-greed': '寅虎',
      // 羊＝资金面＋ETF、狗＝永续持仓＋资金费率（用户 2026-12-05）；美债并入辰龙、猪归日报、牛归日历播报。
      // 2026-12-10（`69564d82a`）：日历发布解读的署名从辰龙**移交丑牛**，与日历播报同一只；辰龙只剩美债。
      // 读者重跑与未知来源都**不配生肖**：键还在，值显式登记为空（缺键与空名是两件事）。
      'ust-rates': '辰龙', dailyBriefing: '卯兔', calendarBroadcast: '丑牛', scheduledOpen: '酉鸡', readerRerun: '', unknown: ''
    })
  })

  it('uses the animal alone in English — no transliterated branch name', () => {
    expect(en).toEqual({
      'market-state': 'Rat', 'news-sentiment': 'Monkey', 'macro-calendar': 'Ox', 'etf-flows': 'Goat',
      'open-interest': 'Dog', capital: 'Goat', 'funding-rate': 'Dog', 'fear-greed': 'Tiger',
      'ust-rates': 'Dragon', dailyBriefing: 'Rabbit', calendarBroadcast: 'Ox', scheduledOpen: 'Rooster', readerRerun: '', unknown: ''
    })
    // 英文里不许出现拼音化的地支。
    for (const name of Object.values(en)) expect(['Zi', 'Chou', 'Yin', 'Mao', 'Chen', 'Si', 'Wu', 'Wei', 'Shen', 'You', 'Xu', 'Hai']).not.toContain(name)
  })

  it('keeps every declared source with an emoji, except the two the user said have none', () => {
    // 未知来源不配生肖（2026-12-03）；读者重跑也不配（2026-12-05：头像跟被重跑的那条走）。
    for (const key of badgeKeys as readonly string[]) {
      const badge = (analysisPosterModuleBadges as Record<string, { emoji: string } | undefined>)[key]
        ?? (analysisPosterNonModuleBadges as Record<string, { emoji: string } | undefined>)[key]
      if (key === 'unknown' || key === 'readerRerun') { expect(badge?.emoji, key).toBe(''); continue }
      expect(badge?.emoji, key).toBeTruthy()
    }
  })

  it('gives 卯兔 to the daily briefing and to nothing else', () => {
    // 用户 2026-12-05：日报改配卯兔（卯时出报）；猪改去看行情做交易，表里暂不占键。
    expect(zh.dailyBriefing).toBe('卯兔')
    expect(zh['ust-rates']).toBe('辰龙')
    const rabbitOwners = Object.entries(zh).filter(([, name]) => name === '卯兔').map(([key]) => key)
    expect(rabbitOwners).toEqual(['dailyBriefing'])
    // 辰龙只剩美债（`69564d82a` 把日历发布解读移交丑牛）。
    const dragonOwners = Object.entries(zh).filter(([, name]) => name === '辰龙').map(([key]) => key).sort()
    expect(dragonOwners).toEqual(['ust-rates'])
    // 丑牛有两位：日历发布解读与日历播报（同一只牛、同一件事的两个落点）。
    const oxOwners = Object.entries(zh).filter(([, name]) => name === '丑牛').map(([key]) => key).sort()
    expect(oxOwners).toEqual(['calendarBroadcast', 'macro-calendar'])
  })
})
