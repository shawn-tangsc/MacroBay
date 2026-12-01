import { describe, expect, it } from 'vitest'

import { productText } from './productText'

/**
 * 盘口那三档的时间写法（用户 2026-12-02 截图：「盘口定时的时间怎么那么怪？能不能给我一个具体的时间？」）。
 *
 * 那条那一行同时出现「（24:00）」「（开盘 00:00 GMT+8）」「（00:05:50 GMT+8 起）」——读者以为在说三件事。
 * 现在开盘时刻只在**那一句话里**出现一次，且一律整点 24 小时制：**24:00 写成 00:00**。
 */
describe('the session-slot copy names one open time', () => {
  it('never says 24:00 anywhere in the copy table', () => {
    const serialized = JSON.stringify(productText)
    expect(serialized).not.toContain('24:00')
  })

  it('names each open the way a clock does, in both languages', () => {
    const zh = productText['zh-CN'].pages.intelligence.portal.analysisTimeline.triggerStatus
    const en = productText['en-US'].pages.intelligence.portal.analysisTimeline.triggerStatus
    expect(zh.reasons['session-slot-asia']).toBe('亚洲盘开盘（08:00）')
    expect(zh.reasons['session-slot-europe']).toBe('欧洲盘开盘（16:00）')
    expect(zh.reasons['session-slot-us']).toBe('美洲盘开盘（00:00）')
    expect(en.reasons['session-slot-asia']).toBe('Asian open (08:00)')
    expect(en.reasons['session-slot-europe']).toBe('European open (16:00)')
    expect(en.reasons['session-slot-us']).toBe('US open (00:00)')
  })

  it('has one wording for on time and one for late, in both languages', () => {
    const zh = productText['zh-CN'].pages.intelligence.portal.analysisTimeline.triggerStatus
    const en = productText['en-US'].pages.intelligence.portal.analysisTimeline.triggerStatus
    expect(zh.slotOnTime).toBeTruthy()
    expect(zh.slotLateBy).toContain('{minutes}')
    expect(zh.slotLateBy).toContain('{seconds}')
    expect(en.slotOnTime).toBeTruthy()
    expect(en.slotLateBy).toContain('{minutes}')
    expect(en.slotLateBy).toContain('{seconds}')
  })
})
