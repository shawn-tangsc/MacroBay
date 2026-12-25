import { describe, expect, it } from 'vitest'

import { activeStructureWindowReminders, structureWindowReminders } from '@capabilities/event-watch/browser'

const at = (iso: string): readonly string[] =>
  activeStructureWindowReminders(Date.parse(iso)).map((item) => `${item.title}:${item.phaseLabel}`)

describe('辰龙 · 结构日窗口提醒', () => {
  it('执行日尾盘（15:00–16:15 ET）命中四巫日、季度调整执行、纳指年度重排执行', () => {
    expect(at('2026-12-18T20:05:00.000Z')).toEqual([
      '四巫日:执行',
      '指数季度调整:执行',
      '纳指100年度重排:执行'
    ])
  })

  it('生效日开盘（09:30–10:30 ET）命中季度调整与纳指年度重排生效', () => {
    expect(at('2026-12-21T14:35:00.000Z')).toEqual([
      '指数季度调整:生效',
      '纳指100年度重排:生效'
    ])
  })

  it('纳指年度重排公告：收盘后到下一交易日开盘', () => {
    expect(at('2026-12-11T21:30:00.000Z')).toEqual(['纳指100年度重排:公告'])
    expect(at('2026-12-12T03:00:00.000Z')).toEqual(['纳指100年度重排:公告'])
    expect(at('2026-12-14T14:29:00.000Z')).toEqual(['纳指100年度重排:公告'])
  })

  it('罗素年度重构：single 行按执行收盘展开，生效落到下一交易日开盘；夏令时也按美东算', () => {
    expect(at('2027-06-25T20:05:00.000Z')).toEqual(['罗素年度重构:执行'])
    expect(at('2027-06-28T13:35:00.000Z')).toEqual(['罗素年度重构:生效'])
  })

  it('MSCI 季度调整同样展开执行与生效', () => {
    expect(at('2027-05-31T20:05:00.000Z')).toEqual(['MSCI季度调整:执行'])
    expect(at('2027-06-01T13:35:00.000Z')).toEqual(['MSCI季度调整:生效'])
  })

  it('窗口外不提醒', () => {
    expect(at('2026-12-18T19:00:00.000Z')).toEqual([])
    expect(at('2026-12-21T15:31:00.000Z')).toEqual([])
  })

  it('触发时点按相位：执行收盘前 60 分钟预案/收盘后 15 分钟复盘；生效开盘前 60 分钟预案/开盘后 15 分钟复盘；公告收盘后 15 分钟预案', () => {
    const at = (iso: string, key: string) => structureWindowReminders(Date.parse(iso)).find((item) => item.eventKey === key)
    const execution = at('2026-12-18T12:00:00.000Z', 'structure:market.quad-witching:2026-12-18:execution')
    expect(execution?.phaseAt).toBe('2026-12-18T21:00:00.000Z') // 16:00 ET
    expect(execution?.planAt).toBe('2026-12-18T20:00:00.000Z') // 15:00 ET
    expect(execution?.conclusionAt).toBe('2026-12-18T21:15:00.000Z') // 16:15 ET
    const effective = at('2026-12-21T12:00:00.000Z', 'structure:market.index-rebalance-quarterly:2026-12-21:effective')
    expect(effective?.phaseAt).toBe('2026-12-21T14:30:00.000Z') // 09:30 ET
    expect(effective?.planAt).toBe('2026-12-21T13:30:00.000Z') // 08:30 ET
    expect(effective?.conclusionAt).toBe('2026-12-21T14:45:00.000Z') // 09:45 ET
    const announcement = at('2026-12-11T12:00:00.000Z', 'structure:market.index-rebalance-annual:2026-12-11:announcement')
    expect(announcement?.phaseAt).toBe('2026-12-11T21:00:00.000Z') // 16:00 ET 收盘后
    expect(announcement?.planAt).toBe('2026-12-11T21:15:00.000Z') // 16:15 ET
    expect(announcement?.conclusionAt).toBeUndefined()
  })
})
