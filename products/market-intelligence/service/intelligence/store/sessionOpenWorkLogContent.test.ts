import { describe, expect, it } from 'vitest'

import { isSessionOpenTrigger, SESSION_OPEN_SUMMARY_MISSING, sessionOpenWorkLogSummary } from './sessionOpenWorkLogContent'

describe('盘口那一行的摘要：只搬这一跑的四段正文', () => {
  it('前两段就是摘要的两行，原样搬、不裁句', () => {
    const summary = sessionOpenWorkLogSummary({
      previous: '过去 8 小时 BTC −1.2%、ETH −0.9%，BTC 跌得更多。',
      judgement: '持仓减 1.8%、费率翻负，是去杠杆不是新空。',
      expectation: '后面 8 小时没有新的高重要性发布。',
      plan: '建议：等确认再进。'
    })
    expect(summary).toBe('过去 8 小时 BTC −1.2%、ETH −0.9%，BTC 跌得更多。\n持仓减 1.8%、费率翻负，是去杠杆不是新空。')
    // 只有两行（两段），第三、四段不进摘要。
    expect(summary?.split('\n')).toHaveLength(2)
  })

  it('只有一段就给一行；空白段当作没有', () => {
    expect(sessionOpenWorkLogSummary({ previous: '过去 8 小时横盘。', judgement: '   ' })).toBe('过去 8 小时横盘。')
    expect(sessionOpenWorkLogSummary({ previous: null, judgement: '费率翻负。' })).toBe('费率翻负。')
  })

  it('两段都没读到返回 undefined，由调用方写缺口句——不在这里写「无数据」', () => {
    expect(sessionOpenWorkLogSummary(undefined)).toBeUndefined()
    expect(sessionOpenWorkLogSummary({})).toBeUndefined()
    // 缺口句点名窗口，且说明这是缺口不是市场没事。
    expect(SESSION_OPEN_SUMMARY_MISSING).toContain('8 小时')
    expect(SESSION_OPEN_SUMMARY_MISSING).toContain('没有读到')
  })

  it('只认三个盘口触发键', () => {
    expect(isSessionOpenTrigger('schedule.asia.open')).toBe(true)
    expect(isSessionOpenTrigger('schedule.europe.open')).toBe(true)
    expect(isSessionOpenTrigger('schedule.us.open')).toBe(true)
    expect(isSessionOpenTrigger('schedule.us.close')).toBe(false)
    expect(isSessionOpenTrigger('signal.market-state.range-break-btc')).toBe(false)
    expect(isSessionOpenTrigger(undefined)).toBe(false)
  })
})
