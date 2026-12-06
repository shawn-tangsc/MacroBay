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

  it('answers "no role" for anything it has not been taught yet, instead of guessing', () => {
    for (const key of ['signal.market-state.x', 'manual.rerun', 'calendar.refresh', '', 'schedule', 'schedule.unknown.open']) {
      expect(dshAnalysisRoleForTrigger(key), key).toBeUndefined()
    }
    expect(dshAnalysisRoleForTrigger(undefined)).toBeUndefined()
  })
})
