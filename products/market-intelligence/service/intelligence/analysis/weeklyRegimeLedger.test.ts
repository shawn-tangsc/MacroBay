import { describe, expect, it } from 'vitest'

import { nextWeeklyRegimeDueAt, weeklyRegimeHorizonMs } from '@capabilities/market-watch'
import { predictionErrorClassOf, isCodeFillableErrorClass } from '@platform/ai/analysis-run/run/predictionErrorClass'
import { codeFillablePredictionErrorClasses, predictionErrorClasses } from '@capabilities/briefing/browser'

/**
 * 判断台账的两条纯判据（需求稿 185 / 方案 186）：周档到期时刻、错因归类。
 *
 * 要点：① 到期＝**下一个周一 08:00（读者时区）**并定格成 UTC，不是写死 08:00Z；
 * ② 代码只填拿得出证据的四档错因，`wrong-leg` / `judgement-wrong` 只归人工/复盘。
 */
describe('周档到期：下一个周一 08:00（读者时区），定格成 UTC', () => {
  it('上海：周日中午生成 → 周一 08:00 北京 = 00:00Z', () => {
    expect(nextWeeklyRegimeDueAt('2026-12-13T04:00:00.000Z', 'Asia/Shanghai')).toBe('2026-12-14T00:00:00.000Z')
  })

  it('纽约（EST，−5）：同一时刻生成 → 13:00Z，不是 08:00Z', () => {
    expect(nextWeeklyRegimeDueAt('2026-12-13T04:00:00.000Z', 'America/New_York')).toBe('2026-12-14T13:00:00.000Z')
  })

  it('严格晚于此刻：周一 08:00 刚跑完，下一次到期是下周一', () => {
    expect(nextWeeklyRegimeDueAt('2026-12-14T00:00:00.000Z', 'Asia/Shanghai')).toBe('2026-12-21T00:00:00.000Z')
  })

  it('输入解析不了：返回 undefined，不猜一个时刻', () => {
    expect(nextWeeklyRegimeDueAt('not-an-instant', 'Asia/Shanghai')).toBeUndefined()
  })

  it('窗口长度按实际时刻算（周日中午生成 → 到周一 08:00 是 20 小时）', () => {
    expect(weeklyRegimeHorizonMs('2026-12-13T04:00:00.000Z', '2026-12-14T00:00:00.000Z')).toBe(20 * 3_600_000)
  })
})

describe('错因归类：代码只填拿得出证据的四档', () => {
  it('成立/无法核验：没有错，谈不上错因', () => {
    expect(predictionErrorClassOf({ status: 'confirmed' })).toBe('unattributed')
    expect(predictionErrorClassOf({ status: 'insufficient-data', missingLegs: ['dxy'] })).toBe('unattributed')
  })

  it('窗口太短优先于缺腿（先看结构，再看数据）', () => {
    expect(predictionErrorClassOf({ status: 'invalidated', windowTooShort: true, missingLegs: ['dxy'] })).toBe('window-too-short')
  })

  it('依赖的腿缺读数且当时没记缺口 → leg-missing-unreported', () => {
    expect(predictionErrorClassOf({ status: 'invalidated', missingLegs: ['dxy'] })).toBe('leg-missing-unreported')
  })

  it('窗口内有日历事件 → event-shock；什么证据都没有 → unattributed（不是「判据错」）', () => {
    expect(predictionErrorClassOf({ status: 'invalidated', eventShock: true })).toBe('event-shock')
    expect(predictionErrorClassOf({ status: 'invalidated' })).toBe('unattributed')
  })

  it('代码永远填不出 wrong-leg / judgement-wrong（这两档只归人工/复盘）', () => {
    const produced = new Set<string>()
    for (const status of ['confirmed', 'partially-confirmed', 'invalidated', 'insufficient-data'] as const) {
      for (const windowTooShort of [false, true]) {
        for (const eventShock of [false, true]) {
          for (const missingLegs of [undefined, [], ['btc']] as const) {
            produced.add(predictionErrorClassOf({ status, windowTooShort, eventShock, ...(missingLegs === undefined ? {} : { missingLegs }) }))
          }
        }
      }
    }
    expect(produced.has('wrong-leg')).toBe(false)
    expect(produced.has('judgement-wrong')).toBe(false)
    for (const value of produced) expect(isCodeFillableErrorClass(value)).toBe(true)
    // 闭集六值、代码可填四值，两边对得上：剩下的两档就是人工/复盘的。
    expect([...predictionErrorClasses].filter(value => !isCodeFillableErrorClass(value)).sort()).toEqual(['judgement-wrong', 'wrong-leg'])
    expect(codeFillablePredictionErrorClasses).toHaveLength(4)
  })
})
