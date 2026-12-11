import { describe, expect, it } from 'vitest'

import {
  calendarValueFilledJudgePolicy, calendarValueFilledJudgePrompt, calendarValueFilledRuleBlock,
  buildCalendarValueFilledRequest, parseCalendarValueFilledJudgement, renderCalendarValueFilledNotification
} from './calendarValueFilledJudge'

/**
 * 「该不该推」由丑牛自己判断（用户 2026-12-11）：一次短问、输出 push/skip + 一句具体理由。
 * 这里钉的是**形状与硬闸**，不是理由写得好不好（那由模型负责，不许用规则卡它）。
 */
describe('补值推送：判断的形状与三条硬闸', () => {
  const facts = {
    measure: 'consensus' as const, metricKey: 'US.CPI.NSA.YOY', periodKey: '2026-11',
    tier: 1 as const, releaseMinutesFromNow: 120, readerHasValue: false, value: '3.7%', pushedTodayCount: 0
  }

  it('提示词只给事实，并明确「判断不了就说看不清」', () => {
    const prompt = calendarValueFilledJudgePrompt(facts)
    expect(prompt).toContain('US.CPI.NSA.YOY')
    expect(prompt).toContain('3.7%')
    expect(prompt).toContain('一小时最多 3 条'.replace('一', '每'))
    expect(prompt).toContain('判断不了')
  })

  it('解析只认形状：push/skip + 非空理由；解析不出＝判断不可用', () => {
    expect(parseCalendarValueFilledJudgement('{"decision":"push","reason":"一级指标、读者没有预期、刚补到 3.7%"}'))
      .toEqual({ decision: 'push', reason: '一级指标、读者没有预期、刚补到 3.7%' })
    expect(parseCalendarValueFilledJudgement('{"decision":"maybe","reason":"x"}')).toBeUndefined()
    expect(parseCalendarValueFilledJudgement('{"decision":"push","reason":"  "}')).toBeUndefined()
    expect(parseCalendarValueFilledJudgement('an·把正文、不带 JSON')).toBeUndefined()
  })

  it('三条硬闸：免打扰 / 每小时上限 / 同值重复（判断为 push 也可能被闸掉）', () => {
    expect(calendarValueFilledRuleBlock({ quietHours: true, pushesThisHour: 0, duplicate: false })).toBe('quiet-hours')
    expect(calendarValueFilledRuleBlock({ quietHours: false, pushesThisHour: calendarValueFilledJudgePolicy.maximumPushesPerHour, duplicate: false })).toBe('hourly-cap')
    expect(calendarValueFilledRuleBlock({ quietHours: false, pushesThisHour: 0, duplicate: true })).toBe('duplicate')
    expect(calendarValueFilledRuleBlock({ quietHours: false, pushesThisHour: 0, duplicate: false })).toBeUndefined()
  })

  it('正文：事件名 · 期次 + 测度值域名；超过三项写「等 N 项」', () => {
    const content = renderCalendarValueFilledNotification({
      eventName: 'CPI 年率', periodKey: '2026-11',
      items: [
        { measure: 'consensus', value: '3.7%', domain: 'bea.gov' },
        { measure: 'actual', value: '3.7%', domain: 'bls.gov' },
        { measure: 'previous', value: '3.6%', domain: 'bls.gov' },
        { measure: 'actual', value: '3.8%', domain: 'bls.gov' }
      ]
    })!
    expect(content['zh-CN']!.body).toContain('CPI 年率 · 2026-11 期')
    expect(content['zh-CN']!.body).toContain('网上共识 3.7% · bea.gov')
    expect(content['zh-CN']!.body).toContain('等 4 项')
    expect(content['zh-CN']!.body).not.toContain('3.8%')
  })

  it('去重键＝事件键 + 「测度=值」指纹：同值同键、值变了换键', () => {
    const content = renderCalendarValueFilledNotification({ eventName: 'CPI', periodKey: '2026-11',
      items: [{ measure: 'consensus', value: '3.7%', domain: 'bea.gov' }] })!
    const a = buildCalendarValueFilledRequest({ eventKey: 'k', content, items: [{ measure: 'consensus', value: '3.7%' }], occurredAt: 'x' })
    const b = buildCalendarValueFilledRequest({ eventKey: 'k', content, items: [{ measure: 'consensus', value: '3.7%' }], occurredAt: 'y' })
    const revised = buildCalendarValueFilledRequest({ eventKey: 'k', content, items: [{ measure: 'consensus', value: '3.8%' }], occurredAt: 'z' })
    expect(a.dedupeVars).toEqual(b.dedupeVars)
    expect(revised.dedupeVars).not.toEqual(a.dedupeVars)
    expect(a.narrowedDisruptionLevels).toEqual(['channel'])
  })
})
