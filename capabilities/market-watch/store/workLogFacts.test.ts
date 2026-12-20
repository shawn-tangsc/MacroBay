import { describe, expect, it } from 'vitest'

import {
  WORK_LOG_OBJECT_UNAVAILABLE,
  marketStateRefusalWorkLogContent,
  workLogObjectOf,
  workLogSummaryOf
} from './workLogFacts'

/**
 * 殿上那一行的「对象 + 摘要」（Chief 2026-12-11）。
 *
 * 真库查证：`agent_hall_work_log` 的 `title_params_json` 与 `payload_json` 全是 `{}`，列表只能显示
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
    // 分析运行那一行不再写「运行状态」式摘要——盘口的摘要是四段正文前两段，由写点给（见下一条）。
    expect(workLogSummaryOf({ eventKind: 'work', status: 'succeeded', triggerKey: 'schedule.europe.open' })).toBeUndefined()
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
    expect(summary).toBeDefined()
    expect(summary).toContain('BTC 突破近三日区间')
    expect(summary).toContain('skipped')
    expect(summary).toContain('day-budget-exhausted')
    expect((summary ?? '').split('；').length).toBeLessThanOrEqual(2)
  })

  /**
   * 产品裁决（2026-12-11，架构师签）：`payload.summary` 只放读者可读的摘要，
   * **运行状态一律不进这一格**——状态交给 `status` 列与失败码，殿上用状态牌。
   * 分析运行这一行的摘要是各档内容模块给的；给不出就整个字段缺席（空着比写假信息好）。
   */
  it('分析运行那一行不给「运行状态」式摘要（缺席，不是空串）', () => {
    expect(workLogSummaryOf({ eventKind: 'work', status: 'succeeded' })).toBeUndefined()
    expect(workLogSummaryOf({ eventKind: 'work', status: 'failed', failureCode: 'analysis-timeout' })).toBeUndefined()
    // 规则触发那一行自带一句可读事实，仍要写；失败码仍不许丢。
    const rule = workLogSummaryOf({ eventKind: 'rule-trigger', status: 'failed', triggerKey: 'signal.market-state.range-break-btc', failureCode: 'analysis-timeout' })
    expect(rule).toContain('规则命中')
    expect(rule).toContain('analysis-timeout')
  })

  it('W3 拒绝行：本线规则给对象与摘要；别人的键或推不出对象一律 undefined', () => {
    expect(marketStateRefusalWorkLogContent({
      triggerKey: 'signal.market-state.range-break-btc',
      errorCode: 'day-budget-exhausted',
      moduleId: 'market-state'
    })).toEqual({
      titleParams: { object: 'BTC 突破近三日区间' },
      payload: { summary: '规则命中：BTC 突破近三日区间；状态 refused · 失败码 day-budget-exhausted' }
    })
    expect(marketStateRefusalWorkLogContent({
      triggerKey: 'signal.open-interest.window-gap',
      errorCode: 'day-budget-exhausted',
      moduleId: 'open-interest'
    })).toBeUndefined()
    expect(marketStateRefusalWorkLogContent({
      triggerKey: 'signal.market-state.range-break-unlisted',
      errorCode: 'day-budget-exhausted',
      moduleId: 'market-state'
    })).toBeUndefined()
    expect(marketStateRefusalWorkLogContent({
      triggerKey: 'manual.refresh',
      errorCode: 'day-budget-exhausted',
      moduleId: 'market-state'
    })).toBeUndefined()
  })
})
