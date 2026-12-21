import { describe, expect, it } from 'vitest'

import { analysisRunLineOf } from '../service/intelligence/analysis-runtime/analysisTriggerSourcePolicy'
import { dshAnalysisRoleForTrigger } from '@products/market-intelligence/service/intelligence/analysis-runtime/analysisDshRoles'

/**
 * 每日兜底（用户 2026-12-08「宁可每天一条，也不要两天静默」）：
 * 辰龙写、记日历线额度，不占事件线。能力侧的到期判定与入队一跳已迁回 macro-research 包。
 */
describe('每日兜底的归属', () => {
  it('is written by 辰龙 and lands on the calendar line, not the event line', () => {
    expect(dshAnalysisRoleForTrigger('schedule.macro.daily', 'ust-rates')?.agentId).toBe('zodiac-dragon')
    expect(analysisRunLineOf('schedule.macro.daily')).toBe('calendar')
  })
})
