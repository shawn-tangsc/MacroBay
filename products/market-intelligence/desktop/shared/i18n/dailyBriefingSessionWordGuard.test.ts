import { describe, expect, it } from 'vitest'

import { productText } from './productText'

/**
 * 同一个词，两张表：日历页说「美股开市延后」，日报页头说「今日美股开市延后」。
 *
 * 这条守卫钉的是**关系**，不是两串字面量相等——简报那句比日历多一个「今日」（它说的是今天），
 * 英文同理多一个 today。以前两边只是注释里说「对齐」，哪天日历那半句改了词，简报这边不会红，
 * 读者就会在两页看到两种说法。
 *
 * 反证：改任意一边的用词，前缀关系断掉，这条立刻红。
 */
describe('「开市延后」两张表必须是同一个词', () => {
  const calendar = productText['zh-CN'].pages.intelligence.portal.calendar.holiday
  const calendarEn = productText['en-US'].pages.intelligence.portal.calendar.holiday
  const briefing = productText['zh-CN'].pages.intelligence.portal.dashboard.dailyBriefing.session
  const briefingEn = productText['en-US'].pages.intelligence.portal.dashboard.dailyBriefing.session

  it('中文：简报那句 = 「今日」+ 日历的月格短词', () => {
    expect(briefing.lateOpen).toBe(`今日${calendar.cell.lateOpen}`)
  })

  it('英文：简报那句= 日历主句的开市延后那一半 + today', () => {
    // 日历主句是「US market opens late · Crypto trades as usual」：取前半句，再补 today。
    const half = calendarEn.lateOpen.split(' · ')[0]!
    expect(briefingEn.lateOpen).toBe(`${half} today`)
  })

  it('加密那半句不抄进简报的文案：海报自己有一条，重复就是两处说法', () => {
    expect(calendar.cell.lateOpen).not.toContain('加密')
    expect(briefing.lateOpen).not.toContain('加密')
  })
})