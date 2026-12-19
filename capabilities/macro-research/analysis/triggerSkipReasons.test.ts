import { describe, expect, it } from 'vitest'

import {
  copyKeyOf, isGapReason, triggerSkipReasonCodes, triggerSkipReasonCopyKeys, triggerSkipReasonsWithoutProducer
} from './triggerSkipReasons'

/**
 * 理由码登记处的守卫。
 *
 * 这一族 2026-12-06 之前**根本不存在**（`market-closed` / `no-new-reading` / `no-meeting` /
 * `baseline-too-old` 全仓零命中，`read-failed` 只在注释里），所以它需要的不是「再写一遍类型」，
 * 而是三件会被忘记的事：每个码都有文案键、缺口与预期内分得开、以及**声明与产出点闭合**。
 */

describe('触发跳过理由：一处闭集', () => {
  it('每个码都有文案键，键名与码一一对应（多一个少一个都红）', () => {
    expect(Object.keys(triggerSkipReasonCopyKeys).sort()).toEqual([...triggerSkipReasonCodes].sort())
    for (const code of triggerSkipReasonCodes) {
      expect(triggerSkipReasonCopyKeys[code]).toBe(`intelligence.triggerSkip.${code}`)
      expect(copyKeyOf(code)).toBe(triggerSkipReasonCopyKeys[code])
    }
  })

  it('借用的 no-baseline 走它自己的那一句，不在这里再造一条同义码', () => {
    expect(copyKeyOf('no-baseline')).toBe('marketPulse.changeReason.no-baseline')
    // 借用码不在自己的闭集里：两处都登记就是同一句话有两个出处。
    expect((triggerSkipReasonCodes as readonly string[]).includes('no-baseline')).toBe(false)
  })

  it('缺口与预期内分开：休市和源被关掉不是缺口', () => {
    expect(triggerSkipReasonCodes.filter(isGapReason).sort()).toEqual(['baseline-too-old', 'no-new-reading', 'read-failed'])
    for (const reason of ['market-closed', 'source-disabled', 'no-meeting'] as const) {
      expect(isGapReason(reason)).toBe(false)
    }
  })

  it('声明与产出点闭合：没有产出点的码必须逐个写明理由，一个也不许悄悄留着', () => {
    // 本线今天能产出的（判定函数出口）与「暂无产出点」的清单合起来必须正好是整个闭集。
    // 只有**自己的**码在这里逐一对账；borrowed 的 no-baseline 由上面那条用例单独管。
    const produced = ['no-new-reading', 'baseline-too-old', 'read-failed', 'source-disabled'] as const
    const without = Object.keys(triggerSkipReasonsWithoutProducer) as readonly string[]
    expect([...produced, ...without].sort()).toEqual([...triggerSkipReasonCodes].sort())
    // 每个「暂无产出点」的码都要写清为什么，空字符串等于没写。
    for (const [code, why] of Object.entries(triggerSkipReasonsWithoutProducer)) {
      expect(code.length).toBeGreaterThan(0)
      expect(why.length).toBeGreaterThan(40)
    }
  })
})
