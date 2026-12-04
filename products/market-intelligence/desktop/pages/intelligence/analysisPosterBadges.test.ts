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

  it('has the five non-module triggers, so the table is fourteen entries in total', () => {
    // 五档：盘口／重跑／来源未知／日报（用户 2026-12-03：猪归日报）／日历播报（用户 2026-12-04：丑牛也要进殿）。
    expect([...analysisPosterNonModuleKeys].sort()).toEqual(['calendarBroadcast', 'dailyBriefing', 'readerRerun', 'scheduledOpen', 'unknown'])
    expect(Object.keys(analysisPosterModuleBadges).length + Object.keys(analysisPosterNonModuleBadges).length).toBe(14)
  })

  it('splits shapes by how the run was started', () => {
    for (const badge of Object.values(analysisPosterModuleBadges)) expect(badge.shape).toBe('circle')
    expect(analysisPosterNonModuleBadges.scheduledOpen.shape).toBe('square')
    expect(analysisPosterNonModuleBadges.readerRerun.shape).toBe('square')
    // 虚线本身就表达「判不出来」，不是「没有」。
    expect(analysisPosterNonModuleBadges.unknown.shape).toBe('dashed')
  })

  it('gives every source its own animal, except the ones the user said share one or have none', () => {
    // 2026-12-03：美债利率并入宏观发布（同辰龙）、未知来源不配生肖（空）。其余一档一枚。
    const all = [...Object.values(analysisPosterModuleBadges), ...Object.values(analysisPosterNonModuleBadges)]
      .filter(badge => badge.emoji !== '' && badge.emoji !== '🐉')
    void all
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
    expect(analysisPosterBadgeFor({ moduleId: 'not-a-module' }).emoji).toBe('')
    expect(analysisPosterBadgeFor({}).emoji).toBe('')
  })

  /**
   * 取徽记的唯一入口：时间轴、结论卡、详情三处都调它。
   *
   * R44 起模块归属由**运行行**带出来（`moduleId`），不再从触发键里解析模块——键只用来判
   * `schedule.*` / `manual.*` 两种非模块触发。三态各有一支：
   * 有值→对应生肖；`null`→按精确键族判盘口/重跑，判不出就牛；缺席→旧行，牛。
   */
  describe('analysisPosterBadgeForRun', () => {
    it('takes the module from the run, so the two merged pairs stay apart', () => {
      // 资金面 / 市场资金流：分类都是「资金面」，动物必须不同。
      expect(analysisPosterBadgeForRun({ moduleId: 'capital' })?.badge.emoji).toBe('🐐')
      expect(analysisPosterBadgeForRun({ moduleId: 'etf-flows' })?.badge.emoji).toBe('🐰')
      // 持仓 / 费率：分类都是「永续持仓」，动物必须不同。
      expect(analysisPosterBadgeForRun({ moduleId: 'open-interest' })?.badge.emoji).toBe('🐶')
      expect(analysisPosterBadgeForRun({ moduleId: 'funding-rate' })?.badge.emoji).toBe('🐍')
    })

    it('gives every module in the closed set a badge — and never the ox', () => {
      for (const moduleId of moduleSignalPolicy.modules) {
        const badge = analysisPosterBadgeForRun({ moduleId })?.badge
        expect(badge?.emoji, moduleId).not.toBe('🐮')
        expect(badge?.shape, moduleId).toBe('circle')
      }
    })

    it('reads the two non-module families from the exact key when the run has no module', () => {
      const scheduled = analysisPosterBadgeForRun({ moduleId: null, triggerKey: 'schedule.asia.open' })
      expect(scheduled?.badge.emoji).toBe('🐴')
      expect(scheduled?.badge.shape).toBe('square')
      expect(analysisPosterBadgeForRun({ moduleId: null, triggerKey: 'manual.refresh' })?.badge.emoji).toBe('🐔')
      expect(analysisPosterBadgeForRun({ moduleId: null, triggerKey: 'manual.initial' })?.badge.shape).toBe('square')
      expect(analysisPosterBadgeForRun({ moduleId: null, triggerKey: 'news.manual' })?.badge.emoji).toBe('🐔')
    })

    it('gives the one calendar-refresh key its own badge — the exact key, not a prefix', () => {
      // 日历刷新：运行行没有模块归属，但它确实由日历刷新引起，所以按**这一个键**补回 🐉，
      // 与旁边那列「宏观发布」自洽。前缀 `calendar.*` 不在其中（见下一条）。
      const refresh = analysisPosterBadgeForRun({ moduleId: null, triggerKey: 'calendar.refresh' })
      expect(refresh?.badge.emoji).toBe('🐉')
      expect(refresh?.badge.shape).toBe('circle')
      expect(refresh?.category).toBe('macroRelease')
    })

    it('does not lend a module to a null-module run whose key it cannot place', () => {
      expect(analysisPosterBadgeForRun({ moduleId: null, triggerKey: 'unmapped.family.key' })?.badge.emoji).toBe('')
      expect(analysisPosterBadgeForRun({ moduleId: null })?.badge.emoji).toBe('')
    })

    it('keeps a historical signal run on the ox even though its key names a module', () => {
      // 那批运行行当年没记模块；从键里反推就是把删掉的猜测装回去。
      // 2026-12-01 起分类也只看 `moduleId`：signal 键 + moduleId 为空 → 来源未知（徽记牛、标签也未知）。
      const historical = analysisPosterBadgeForRun({ moduleId: null, triggerKey: 'signal.market-state.sharp-move' })
      expect(historical?.badge.emoji).toBe('')
      expect(historical?.category).toBe('unknown')
    })

    it('never reads the module out of the trigger key', () => {
      // 历史条目键（`macro.*` / `calendar.*` / `market-reaction.*`）当年不是这些模块发出的：
      // 按前缀归龙是按猜测画来源。今天它们一律是「来源未知」的牛。
      expect(analysisPosterBadgeForRun({ triggerKey: 'macro.actual.first-confirmed' })?.badge.emoji).toBe('')
      expect(analysisPosterBadgeForRun({ triggerKey: 'calendar.publish.confirmed' })?.badge.emoji).toBe('')
      expect(analysisPosterBadgeForRun({ triggerKey: 'market-reaction.15m' })?.badge.emoji).toBe('')
      // 即使键长得像信号，也没人授权渲染层从键里取模块：模块只有运行行能给。
      expect(analysisPosterBadgeForRun({ triggerKey: 'signal.capital.base' })?.badge.emoji).toBe('')
    })

    it('does not dress a missing record as "unknown source"', () => {
      // 记录里压根没带触发键、也没带模块：不是「认不出」，不贴徽记。
      expect(analysisPosterBadgeForRun({})).toBeUndefined()
    })
  })
})
