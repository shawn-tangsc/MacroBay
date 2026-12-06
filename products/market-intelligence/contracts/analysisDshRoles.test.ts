import { describe, expect, it } from 'vitest'

import { agentRoles } from './agentRoles'
import { dshAnalysisRoleForTrigger } from './analysisDshRoles'

/**
 * 分析运行的落款只看这张表：定时盘口 → 酉鸡。认不出来的触发键必须返回 undefined，
 * 不许退回「默认那只」——否则时间轴上会出现一枚不属于它的徽记。
 */
describe('分析运行该交给哪只生肖', () => {
  it('sends the three session-open triggers to 酉鸡, taken from the one role table', () => {
    const rooster = agentRoles.find((role) => role.zodiacKey === 'scheduledOpen')!
    for (const key of ['schedule.asia.open', 'schedule.europe.open', 'schedule.us.open']) {
      expect(dshAnalysisRoleForTrigger(key), key).toEqual({
        zodiacKey: 'scheduledOpen', agentId: rooster.agentId, skillId: rooster.skillId
      })
    }
    expect(dshAnalysisRoleForTrigger('schedule.asia.open')?.agentId).toBe('zodiac-rooster')
  })

  it('sends the "run now" button to 酉鸡 too, but never swallows a news re-read', () => {
    for (const key of ['manual.refresh', 'manual.initial']) {
      expect(dshAnalysisRoleForTrigger(key)?.agentId, key).toBe('zodiac-rooster')
      expect(dshAnalysisRoleForTrigger(key, null)?.agentId, key).toBe('zodiac-rooster')
    }
    // 舆情按条解读：属申猴那档，等那边的切换，这里不许接管。
    expect(dshAnalysisRoleForTrigger('news.manual')).toBeUndefined()
    // 读者重跑某条已有结论：正文跟随那一条的生肖，不一律落盘口。
    expect(dshAnalysisRoleForTrigger('manual.refresh', 'market-state')).toBeUndefined()
  })

  /**
   * 日历发布解读（用户 2026-12-06 22:2x）：辰龙写。两条精确触发键，以及「运行自己的模块就是
   * macro-calendar / ust-rates」——后者保证读者重跑一条日历发布时仍由辰龙写，不落回产品侧作者。
   */
  it('sends the calendar release analysis to 辰龙, including the reader re-run of one', () => {
    for (const key of ['signal.macro-calendar.release-initial', 'signal.macro-calendar.release-review']) {
      const role = dshAnalysisRoleForTrigger(key, 'macro-calendar')
      expect(role?.zodiacKey, key).toBe('macro-calendar')
      expect(role?.agentId, key).toBe('zodiac-dragon')
    }
    // 读者重跑带的是被重跑那条的模块：日历发布与美债利率两条都归辰龙。
    expect(dshAnalysisRoleForTrigger('manual.refresh', 'macro-calendar')?.agentId).toBe('zodiac-dragon')
    expect(dshAnalysisRoleForTrigger('manual.refresh', 'ust-rates')?.agentId).toBe('zodiac-dragon')
    // 别的模块的重跑不跟着变成辰龙。
    expect(dshAnalysisRoleForTrigger('manual.refresh', 'market-state')?.agentId).not.toBe('zodiac-dragon')
  })

  /**
   * 国债/利率路径（Chief 2026-12-06 拍板：不新建 `rate-path`，两条规则同挂 `ust-rates`）。
   * 运行行可能还没带 moduleId（重放、老账本），**精确键自己就得认得出**；前缀与近似键不许被认走。
   */
  it('sends the two ust-rates rule keys to 辰龙 by exact key, without relying on the module column', () => {
    for (const key of ['signal.ust-rates.curve-shift', 'signal.ust-rates.policy-path-repricing']) {
      expect(dshAnalysisRoleForTrigger(key)?.agentId, key).toBe('zodiac-dragon')
      expect(dshAnalysisRoleForTrigger(key, 'ust-rates')?.agentId, key).toBe('zodiac-dragon')
    }
    for (const key of ['signal.ust-rates.curve', 'signal.ust-rates.curve-shift-x', 'signal.ust-rates', 'signal.ust-rates.']) {
      expect(dshAnalysisRoleForTrigger(key), key).toBeUndefined()
    }
    // 别的模块的曲线类键不许沾光：认的是模块 id，不是「名字里带 curve」。
    expect(dshAnalysisRoleForTrigger('signal.market-state.curve-shift')).toBeUndefined()
  })

  it('answers "no role" for anything it has not been taught yet, instead of guessing', () => {
    for (const key of ['signal.market-state.x', 'manual.rerun', 'calendar.refresh', '', 'schedule', 'schedule.unknown.open']) {
      expect(dshAnalysisRoleForTrigger(key), key).toBeUndefined()
    }
    expect(dshAnalysisRoleForTrigger(undefined)).toBeUndefined()
  })
})
