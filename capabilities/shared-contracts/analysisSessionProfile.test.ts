import { describe, expect, it } from 'vitest'

import { specsOf } from './analysisSessionProfile'
import { dragonSectionKeys } from './dragonSections'
import { analysisSessionSlots, isScheduledSlotTriggerKey, slotForTriggerKey, triggerKeyForSlot } from './sessionSlots'

/**
 * ⓪ 层：12 档共用的分析档位形状与槽位闭集只此一份。
 * 产品旧路径原处转出，本用例钉住「形状搬家不改行为」。
 */
describe('分析档位共享形状（shared-contracts）', () => {
  it('specsOf 把一份问题表 + 每问读数白名单展开成问题规格', () => {
    const questions = [
      { id: 'previous' as const, zh: 'Q1', en: 'Q1 en' },
      { id: 'plan' as const, zh: 'Q4', en: 'Q4 en' },
      { id: 'chip' as const, zh: 'Q5', en: 'Q5 en' }
    ]
    const specs = specsOf(questions, { previous: ['price-return-8h'] }, ['previous'], ['expectation'], { previous: { zh: '8 小时价格窗口', en: 'the 8-hour window' } })
    expect(specs.map((spec) => spec.id)).toEqual(['previous', 'plan', 'chip'])
    expect(specs[0]).toMatchObject({
      shape: 'prose', fatal: true, metrics: ['price-return-8h'], family: { zh: '8 小时价格窗口', en: 'the 8-hour window' }
    })
    expect(specs[1]).toMatchObject({ shape: 'prose-plus-two-lines', fatal: false, metrics: [] })
    expect(specs[2]).toMatchObject({ shape: 'chip-line', fatal: false, metrics: [] })
  })

  it('题面自带 shape 优先于按 id 的旧默认（如用 plan 题写散文改口）', () => {
    const specs = specsOf([
      { id: 'plan' as const, zh: '什么情况下改口', en: 'When would the call change', shape: 'prose' }
    ], {}, [], [], {}, {})
    expect(specs[0]).toMatchObject({ id: 'plan', shape: 'prose' })
  })

  it('每问可自带 outputContract：specsOf 原样带出，没给的保持不变', () => {
    const specs = specsOf([
      { id: 'plan' as const, zh: '怎么做', en: 'What to do', shape: 'prose-plus-two-lines', outputContract: '自定义输出约定（含缺口、数据截至）' },
      { id: 'chip' as const, zh: '方向', en: 'Direction', outputContract: '' }
    ], {}, [], [], {}, {})
    expect(specs[0]?.outputContract).toBe('自定义输出约定（含缺口、数据截至）')
    expect(specs[1]?.outputContract).toBe('')
    expect('outputContract' in (specs[0] ?? {})).toBe(true)
  })

  it('槽位闭集是固定三场，触发键一一对应；闭集外的键不猜', () => {
    expect(analysisSessionSlots).toEqual(['asia', 'europe', 'us'])
    expect(analysisSessionSlots.map(triggerKeyForSlot)).toEqual(['schedule.asia.open', 'schedule.europe.open', 'schedule.us.open'])
    expect(slotForTriggerKey('schedule.europe.open')).toBe('europe')
    expect(slotForTriggerKey('manual.refresh')).toBeNull()
    expect(isScheduledSlotTriggerKey('schedule.us.open')).toBe(true)
    expect(isScheduledSlotTriggerKey('schedule.macro.daily')).toBe(false)
  })

  it('辰龙六段闭集顺序原样保留', () => {
    expect(dragonSectionKeys).toEqual(['surprise', 'structure', 'marginal', 'pricing', 'transmission', 'invalidation'])
  })
})
