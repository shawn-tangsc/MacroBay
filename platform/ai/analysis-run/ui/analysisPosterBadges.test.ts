import { describe, expect, it } from 'vitest'

import { MODULE_SIGNAL_MODULE_IDS } from '@platform/ai/analysis-run/contracts/moduleSignalModuleIds'
import { CALENDAR_BROADCAST_ENTRY_TRIGGER_KEY, DAILY_BRIEFING_ENTRY_TRIGGER_KEY } from '@platform/ai/analysis-run/contracts/analysisTriggerOrigin'

import {
  analysisPosterBadgeFor, analysisPosterBadgeForRun, analysisPosterBadgeNameOf, analysisPosterModuleBadges,
  analysisPosterNonModuleBadges, analysisPosterNonModuleKeys
} from '@platform/ai/analysis-run/ui/analysisPosterBadges'

/**
 * 徽记表与模块闭集必须**完全相等**（缺一红、多一红）。
 *
 * 少一枚的表现是那条线的帖子顶着一个空框或错徽记，而界面上没人会报错；多一枚则是加模块时
 * 顺手留下的死档。两边都只能靠这条守卫挡。
 */
describe('analysis poster badges', () => {
  it('covers the module closed set exactly, both directions', () => {
    expect(Object.keys(analysisPosterModuleBadges).sort()).toEqual([...MODULE_SIGNAL_MODULE_IDS].sort())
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
    // **方框与生肖互不绑定**（用户 2026-12-05）：盘口是方框但头像是一枚鸡；读者重跑方框、无头像。
    expect(analysisPosterNonModuleBadges.scheduledOpen.emoji).toBe('🐔')
    expect(analysisPosterNonModuleBadges.readerRerun.emoji).toBe('')
    // 虚线本身就表达「判不出来」，不是「没有」。
    expect(analysisPosterNonModuleBadges.unknown.shape).toBe('dashed')
  })

  it('shares one animal only inside the three pairs the user merged, and leaves three animals unused', () => {
    // 用户 2026-12-05：龙＝宏观发布＋美债利率、羊＝资金面＋ETF 净流、狗＝永续持仓＋资金费率；
    // 定时盘口配酉鸡（报晓＝报时）、日报配卯兔（卯时出报），读者重跑不占生肖；
    // 空出来的亥猪／午马／巳蛇**任何键都不许用**——它们许给了「看行情做交易／复盘／审稿发帖」，
    // 那三档还没有生产者，先挂就是死键。
    const byEmoji = new Map<string, string[]>()
    const entries: [string, { emoji: string }][] = [
      ...Object.entries(analysisPosterModuleBadges).map(([key, badge]) => [key, badge] as [string, { emoji: string }]),
      ...Object.entries(analysisPosterNonModuleBadges).map(([key, badge]) => [key, badge] as [string, { emoji: string }])
    ]
    for (const [key, badge] of entries) {
      if (badge.emoji === '') continue
      byEmoji.set(badge.emoji, [...(byEmoji.get(badge.emoji) ?? []), key].sort())
    }
    // 2026-12-10：日历发布移交丑牛；🐂 因此有两键（丑牛本键 + 日历发布那键），🐉 只剩美债利率。
    expect(byEmoji.get('🐂')?.sort()).toEqual(['calendarBroadcast', 'macro-calendar'])
    expect(byEmoji.get('🐉')).toEqual(['ust-rates'])
    expect(byEmoji.get('🐐')).toEqual(['capital', 'etf-flows'])
    expect(byEmoji.get('🐶')).toEqual(['funding-rate', 'open-interest'])
    for (const [emoji, keys] of byEmoji) {
      if (['🐂', '🐉', '🐐', '🐶'].includes(emoji)) continue
      expect(keys, `${emoji} 撞了`).toHaveLength(1)
    }
    for (const free of ['🐷', '🐴', '🐍']) expect([...byEmoji.keys()], free).not.toContain(free)
  })

  it('drops the separator when a row has no animal, so the name is just the category', () => {
    // 不配生肖的那一档（来源未知）名字只写分类名：留「 · 」在句首会让读者以为头像没加载出来。
    // 生产用的那个解析器（点分键 → 句子），不在这里另写一套遍历。
    const resolve = (key: string): string => ({
      'pages.intelligence.portal.analysisWorkspace.triggerOrigin.zodiac.market-state': '子鼠',
      'pages.intelligence.portal.analysisWorkspace.triggerOrigin.category.marketStatus': '行情观察台',
      'pages.intelligence.portal.analysisWorkspace.triggerOrigin.category.unknown': '来源未知',
      'pages.intelligence.portal.analysisWorkspace.triggerOrigin.separator': ' · '
    } as Record<string, string>)[key] ?? ''
    const noAnimal = analysisPosterBadgeForRun({ moduleId: null, triggerKey: 'something.unknown' })
    expect(analysisPosterBadgeNameOf(noAnimal, resolve)).toBe('来源未知')
    expect(analysisPosterBadgeNameOf(noAnimal, resolve)).not.toContain('·')
    // 有头像的档照旧「干支名 · 来源名」。
    expect(analysisPosterBadgeNameOf(analysisPosterBadgeForRun({ moduleId: 'market-state', triggerKey: 'signal.market-state.sharp-move' }), resolve)).toBe('子鼠 · 行情观察台')
  })

  it('has no dead key: every badge in the table can be produced by a run that really exists', () => {
    // 「不造挂不上的键」（用户 2026-12-05）：复盘／看行情做交易／审稿发帖三档还没有生产者，
    // 提前把它们加进表就是死键。这里按**产出路径**核：模块 id 能产出模块那几枚，
    // 精确触发键能产出非模块那几枚，认不出的键落到 unknown——表里多一枚没有产出的键即红。
    const produced = new Set<string>()
    for (const moduleId of MODULE_SIGNAL_MODULE_IDS) {
      const run = analysisPosterBadgeForRun({ moduleId })
      if (run !== undefined) produced.add(run.key)
    }
    for (const triggerKey of [
      'schedule.asia.open', 'schedule.europe.open', 'schedule.us.open',
      'manual.refresh', 'manual.initial', 'news.manual', 'calendar.refresh',
      DAILY_BRIEFING_ENTRY_TRIGGER_KEY, CALENDAR_BROADCAST_ENTRY_TRIGGER_KEY,
      // 认不出的历史条目键 → unknown（有真实入口，不是死键）。
      'macro.actual.first-confirmed'
    ]) {
      const run = analysisPosterBadgeForRun({ moduleId: null, triggerKey })
      if (run !== undefined) produced.add(run.key)
    }
    const table = [...Object.keys(analysisPosterModuleBadges), ...Object.keys(analysisPosterNonModuleBadges)].sort()
    expect(table).toEqual([...produced].sort())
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
    expect(analysisPosterBadgeFor({ category: 'scheduledOpen' }).emoji).toBe('🐔')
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
    it('puts each merged pair on one animal, keeping their own colour so the two lines stay apart', () => {
      // 用户 2026-12-05：ETF 并入资金面（羊）、费率并入永续持仓（狗）。同头像、不同 token。
      expect(analysisPosterBadgeForRun({ moduleId: 'capital' })?.badge.emoji).toBe('🐐')
      expect(analysisPosterBadgeForRun({ moduleId: 'etf-flows' })?.badge.emoji).toBe('🐐')
      expect(analysisPosterBadgeForRun({ moduleId: 'etf-flows' })?.badge.colorToken)
        .not.toBe(analysisPosterBadgeForRun({ moduleId: 'capital' })?.badge.colorToken)
      expect(analysisPosterBadgeForRun({ moduleId: 'open-interest' })?.badge.emoji).toBe('🐶')
      expect(analysisPosterBadgeForRun({ moduleId: 'funding-rate' })?.badge.emoji).toBe('🐶')
      expect(analysisPosterBadgeForRun({ moduleId: 'funding-rate' })?.badge.colorToken)
        .not.toBe(analysisPosterBadgeForRun({ moduleId: 'open-interest' })?.badge.colorToken)
    })

    it('gives a reader re-run the badge of the run it re-ran, and the default lane when none was named', () => {
      // 用户 2026-12-05：「重跑还是跑的对应生肖的」。模块归属由运行行带出来，所以头像自然跟着它。
      expect(analysisPosterBadgeForRun({ moduleId: 'market-state', triggerKey: 'manual.refresh' })?.badge.emoji).toBe('🐭')
      expect(analysisPosterBadgeForRun({ moduleId: 'news-sentiment', triggerKey: 'manual.initial' })?.badge.emoji).toBe('🐵')
      // 没带模块 = 读者没选链路 → 默认酉鸡那档（`90969aa72`「立即分析」加下拉，默认仍是酉鸡），
      // 与加下拉之前的行为逐字一致；「读者重跑」只留给**带了模块却认不出**的那一种。
      const unnamed = analysisPosterBadgeForRun({ moduleId: null, triggerKey: 'manual.refresh' })
      expect(unnamed?.badge.emoji).toBe('🐔')
      expect(unnamed?.badge.shape).toBe('square')
      expect(unnamed?.category).toBe('scheduledOpen')
      const unrecognized = analysisPosterBadgeForRun({ moduleId: 'not-a-module', triggerKey: 'manual.refresh' })
      expect(unrecognized?.badge.emoji).toBe('')
      expect(unrecognized?.category).toBe('readerRerun')
    })

    it('gives every module in the closed set a badge — and never the ox', () => {
      for (const moduleId of MODULE_SIGNAL_MODULE_IDS) {
        const badge = analysisPosterBadgeForRun({ moduleId })?.badge
        expect(badge?.emoji, moduleId).not.toBe('🐮')
        expect(badge?.shape, moduleId).toBe('circle')
      }
    })

    it('reads the two non-module families from the exact key when the run has no module', () => {
      const scheduled = analysisPosterBadgeForRun({ moduleId: null, triggerKey: 'schedule.asia.open' })
      // 定时盘口＝鸡（报晓＝报时，用户 2026-12-05）；方框仍表达「时钟/人叫的」。
      expect(scheduled?.badge.emoji).toBe('🐔')
      expect(scheduled?.badge.shape).toBe('square')
      // 手动入口不带模块＝默认酉鸡那档（`90969aa72`）；方框仍表达「是人叫起来的」。
      expect(analysisPosterBadgeForRun({ moduleId: null, triggerKey: 'manual.refresh' })?.badge.emoji).toBe('🐔')
      expect(analysisPosterBadgeForRun({ moduleId: null, triggerKey: 'manual.initial' })?.badge.shape).toBe('square')
      // 新闻手动解读不占生肖（用户 2026-12-05）：只剩方框与「读者重跑」这个分类名。
      expect(analysisPosterBadgeForRun({ moduleId: null, triggerKey: 'news.manual' })?.badge.emoji).toBe('')
    })

    it('gives the one calendar-refresh key its own badge — the exact key, not a prefix', () => {
      // 日历刷新：运行行没有模块归属，但它确实由日历刷新引起，所以按**这一个键**补回 🐂（2026-12-10 起归丑牛），
      // 与旁边那列「宏观发布」自洽。前缀 `calendar.*` 不在其中（见下一条）。
      const refresh = analysisPosterBadgeForRun({ moduleId: null, triggerKey: 'calendar.refresh' })
      expect(refresh?.badge.emoji).toBe('🐂')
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
