import { describe, expect, it } from 'vitest'

import { newsAudienceGroupsEmpty, parseNewsAudienceGroups } from '@capabilities/briefing/browser'

/**
 * 三小项受众（用户 2026-12-14）：同一问按 `|` 切三段，缺哪项只缺哪项。
 *
 * 只做形状：不建人群词表、不猜、不补；「无 / 不知道」记缺席，不写占位串。
 */
describe('parseNewsAudienceGroups：谁最关心 · 谁受损 · 谁受益', () => {
  it('三段齐全：按 | 切，去编号与项名，保留各自内容', () => {
    expect(parseNewsAudienceGroups('ETH 合约短线客 | ② 谁受损：ETH 永续多头，资金费率转负后账面承压 | ③ 谁受益：做市商，价差扩大，接货成本更低')).toEqual({
      cared: 'ETH 合约短线客',
      harmed: 'ETH 永续多头，资金费率转负后账面承压',
      benefited: '做市商，价差扩大，接货成本更低'
    })
  })

  it('只写了一段（旧口径）→ 只当「谁最关心」，另两项缺席', () => {
    expect(parseNewsAudienceGroups('做 ETH 合约的短线交易者')).toEqual({ cared: '做 ETH 合约的短线交易者' })
  })

  it('某一项写「无」= 缺席，不写占位串', () => {
    expect(parseNewsAudienceGroups('拉美宏观基金 | 无 | 巴西本地做市商，借波动赚价差')).toEqual({
      cared: '拉美宏观基金',
      benefited: '巴西本地做市商，借波动赚价差'
    })
  })

  it('全角竖线也切；空段当缺席', () => {
    expect(parseNewsAudienceGroups('矿企 ｜  ｜ 交易所')).toEqual({ cared: '矿企', benefited: '交易所' })
  })

  it('什么都认不出：三小项都缺席（不编一群人凑数）', () => {
    const groups = parseNewsAudienceGroups('   ')
    expect(groups).toEqual({})
    expect(newsAudienceGroupsEmpty(groups)).toBe(true)
    expect(newsAudienceGroupsEmpty(parseNewsAudienceGroups('无 | 无 | 无'))).toBe(true)
  })

  it('「谁最关心」仍受 12 字上限约束：超了截断，不丢整条', () => {
    const groups = parseNewsAudienceGroups('关注巴西对冲基金流动性的那批人 | 无 | 无')
    // 句式不是人群名这件事由追问那一环处理（`audienceNeedsFollowUp`），这里只按 12 字截断。
    expect(groups.cared).toBe('关注巴西对冲基金流动性的')
    expect(groups.harmed).toBeUndefined()
    expect(groups.benefited).toBeUndefined()
  })
})
