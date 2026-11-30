import { describe, expect, it } from 'vitest'

import { moduleSignalPolicy } from '../../../contracts/moduleSignal'

import {
  analysisPosterBadgeFor, analysisPosterModuleBadges, analysisPosterNonModuleBadges, analysisPosterNonModuleKeys,
  analysisPosterBadgeForRun
} from './analysisPosterBadges'

/**
 * 徽记表与模块闭集必须**完全相等**（缺一红、多一红）。
 *
 * 少一枚的表现是那条线的帖子顶着一个空框或错徽记，而界面上没人会报错；多一枚则是加模块时
 * 顺手留下的死档。两边都只能靠这条守卫挡。
 */
describe('analysis poster badges', () => {
  it('covers the module closed set exactly, both directions', () => {
    expect(Object.keys(analysisPosterModuleBadges).sort()).toEqual([...moduleSignalPolicy.modules].sort())
  })

  it('has the three non-module triggers, so the table is twelve entries in total', () => {
    expect([...analysisPosterNonModuleKeys].sort()).toEqual(['readerRerun', 'scheduledOpen', 'unknown'])
    expect(Object.keys(analysisPosterModuleBadges).length + Object.keys(analysisPosterNonModuleBadges).length).toBe(12)
  })

  it('splits shapes by how the run was started', () => {
    for (const badge of Object.values(analysisPosterModuleBadges)) expect(badge.shape).toBe('circle')
    expect(analysisPosterNonModuleBadges.scheduledOpen.shape).toBe('square')
    expect(analysisPosterNonModuleBadges.readerRerun.shape).toBe('square')
    // 虚线本身就表达「判不出来」，不是「没有」。
    expect(analysisPosterNonModuleBadges.unknown.shape).toBe('dashed')
  })

  it('gives every source its own animal — no two entries share one', () => {
    const all = [...Object.values(analysisPosterModuleBadges), ...Object.values(analysisPosterNonModuleBadges)]
    expect(new Set(all.map((badge) => badge.emoji)).size).toBe(all.length)
  })

  it('names a color token instead of a color value', () => {
    const all = [...Object.values(analysisPosterModuleBadges), ...Object.values(analysisPosterNonModuleBadges)]
    for (const badge of all) {
      expect(badge.colorToken, badge.emoji).toMatch(/^--[a-z0-9-]+$/)
      // 组件里不允许出现色值：token 名是唯一合法的写法。
      expect(badge.colorToken).not.toMatch(/#[0-9a-f]{3,8}/i)
    }
  })

  it('falls back to the unknown badge instead of guessing a module', () => {
    expect(analysisPosterBadgeFor({ moduleId: 'market-state' }).emoji).toBe('🐭')
    expect(analysisPosterBadgeFor({ category: 'scheduledOpen' }).emoji).toBe('🐴')
    expect(analysisPosterBadgeFor({ moduleId: 'not-a-module' }).emoji).toBe('🐮')
    expect(analysisPosterBadgeFor({}).emoji).toBe('🐮')
  })

  /**
   * 取徽记的唯一入口：时间轴、结论卡、详情三处都调它。
   * 这里钉的是「十一档分类分不出的两对，靠模块 id 分开」——只按分类会给错动物。
   */
  describe('analysisPosterBadgeForRun', () => {
    it('tells apart the two pairs the eleven categories merge', () => {
      // 资金面 / 市场资金流：分类都是「资金面」，动物必须不同。
      expect(analysisPosterBadgeForRun('signal.capital.base')?.badge.emoji).toBe('🐐')
      expect(analysisPosterBadgeForRun('signal.etf-flows.three-day-outflow')?.badge.emoji).toBe('🐰')
      // 持仓 / 费率：分类都是「永续持仓」，动物必须不同。
      expect(analysisPosterBadgeForRun('signal.open-interest.liquidation')?.badge.emoji).toBe('🐶')
      expect(analysisPosterBadgeForRun('signal.funding-rate.sign-flip')?.badge.emoji).toBe('🐍')
    })

    it('classifies the non-module triggers by their key shape', () => {
      const scheduled = analysisPosterBadgeForRun('schedule.asia.open')
      expect(scheduled?.badge.emoji).toBe('🐴')
      expect(scheduled?.badge.shape).toBe('square')
      expect(analysisPosterBadgeForRun('manual.refresh')?.badge.emoji).toBe('🐔')
      expect(analysisPosterBadgeForRun('manual.refresh')?.badge.shape).toBe('square')
    })

    it('maps the one-to-one category back to its module (calendar.refresh → 龙)', () => {
      expect(analysisPosterBadgeForRun('calendar.refresh')?.badge.emoji).toBe('🐉')
    })

    it('places the historical item keys by the explicit prefix table', () => {
      // 今天 255/309 行就是这类键：不归它们，整屏会顶牛。
      expect(analysisPosterBadgeForRun('macro.actual.first-confirmed')?.badge.emoji).toBe('🐉')
      expect(analysisPosterBadgeForRun('calendar.publish.confirmed')?.badge.emoji).toBe('🐉')
      expect(analysisPosterBadgeForRun('market-reaction.15m')?.badge.emoji).toBe('🐭')
      // 表外仍落来源未知，不按包含关系猜。
      expect(analysisPosterBadgeForRun('unrecognized.key')?.badge.emoji).toBe('🐮')
      expect(analysisPosterBadgeForRun('unrecognized.key')?.category).toBe('unknown')
    })

    it('does not guess for a key family it cannot place, and does not use the ox for a missing key', () => {
      // 表外键：判不出模块就是「来源未知」，不猜。
      expect(analysisPosterBadgeForRun('unmapped.family.key')?.badge.emoji).toBe('🐮')
      expect(analysisPosterBadgeForRun('unmapped.family.key')?.category).toBe('unknown')
      // 记录里压根没带触发键：不是「认不出」，不贴徽记。
      expect(analysisPosterBadgeForRun(undefined)).toBeUndefined()
    })
  })
})
