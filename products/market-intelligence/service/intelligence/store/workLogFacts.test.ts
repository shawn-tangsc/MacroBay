import { describe, expect, it } from 'vitest'

import {
  WORK_LOG_OBJECT_UNAVAILABLE,
  workLogObjectOf,
  workLogSummaryOf
} from './workLogFacts'

/**
 * 殿上那一行的「对象 + 摘要」（Chief 2026-12-11）。
 *
 * 真库查证：`mi_work_log` 的 `title_params_json` 与 `payload_json` 全是 `{}`，列表只能显示
 * 「AI 动作 / 规则触发」这种裸类型。这一组钉三件事：对象从触发键推得出、推不出时有固定说法、
 * 摘要永远有一句真话（不许空、最多两行）。
 */
describe('工作日志的对象与摘要', () => {
  it('市场状态的规则键 → 读者名（与那 12 条一处定义，不另抄）', () => {
    expect(workLogObjectOf('signal.market-state.range-break-btc')).toBe('BTC 突破近三日区间')
    expect(workLogObjectOf('signal.market-state.sharp-move-gold')).toBe('黄金急动')
  })

  it('盘口的触发键 → 「HH:MM 开盘 · BTC/ETH」（用户 2026-12-11：殿上要能读出是哪一场）', () => {
    expect(workLogObjectOf('schedule.asia.open')).toBe('08:00 开盘 · BTC/ETH')
    expect(workLogObjectOf('schedule.europe.open')).toBe('16:00 开盘 · BTC/ETH')
    expect(workLogObjectOf('schedule.us.open')).toBe('00:00 开盘 · BTC/ETH')
    // 摘要里也带着它，列表不至于只剩「运行状态」。
    expect(workLogSummaryOf({ eventKind: 'ai-action', status: 'succeeded', triggerKey: 'schedule.europe.open' }))
      .toContain('16:00 开盘 · BTC/ETH')
  })

  it('别的模块的键推不出对象 → undefined（由各自那条线补，不在这里编）', () => {
    expect(workLogObjectOf('signal.news-sentiment.strong-story')).toBeUndefined()
    expect(workLogObjectOf('manual.refresh')).toBeUndefined()
    expect(workLogObjectOf(undefined)).toBeUndefined()
  })

  it('摘要：有两句真话，且不超过两行', () => {
    const summary = workLogSummaryOf({
      eventKind: 'rule-trigger',
      status: 'skipped',
      triggerKey: 'signal.market-state.range-break-btc',
      reasonCode: 'day-budget-exhausted'
    })
    expect(summary).toContain('BTC 突破近三日区间')
    expect(summary).toContain('skipped')
    expect(summary).toContain('day-budget-exhausted')
    expect(summary.split('；').length).toBeLessThanOrEqual(2)
  })

  it('推不出对象时摘要仍有一句真话，绝不空', () => {
    const summary = workLogSummaryOf({ eventKind: 'ai-action', status: 'succeeded' })
    expect(summary).toContain(WORK_LOG_OBJECT_UNAVAILABLE)
    expect(summary.trim()).not.toBe('')
  })

  it('失败码跟着摘要走，不丢', () => {
    expect(workLogSummaryOf({ eventKind: 'ai-action', status: 'failed', failureCode: 'analysis-timeout' }))
      .toContain('analysis-timeout')
  })
})
