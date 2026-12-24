import { describe, expect, it } from 'vitest'

import {
  analysisProfileTexts,
  analysisProfilesByCategory,
  resolveAnalysisProfileForTrigger,
  triggerOriginOf
} from '@capabilities/briefing/browser'
import {
  analysisRoleForTrigger,
  analysisRunLineOf,
  isRegisteredTriggerKey
} from '@capabilities/briefing'

import { POSITIONING_SETTLEMENT_TRIGGER_KEY } from './positioningSettlementTrigger'

describe('戌狗结算点触发键：登记为合法的定时分析来源', () => {
  it('冻结入口认它是登记键，归 scheduled 线（不进事件信号的闸门/时效）', () => {
    expect(isRegisteredTriggerKey(POSITIONING_SETTLEMENT_TRIGGER_KEY)).toBe(true)
    expect(analysisRunLineOf(POSITIONING_SETTLEMENT_TRIGGER_KEY)).toBe('scheduled')
  })

  it('来源分类是「定时 · 永续持仓」，而不是认不出来源或规则触发', () => {
    expect(triggerOriginOf({ triggerKey: POSITIONING_SETTLEMENT_TRIGGER_KEY, moduleId: 'open-interest' }))
      .toEqual({ kind: 'schedule', category: 'perpetualPosition' })
  })

  it('按 moduleId 路由到戌狗的 open-interest 角色与 06-positioning 导读档', () => {
    expect(analysisRoleForTrigger(POSITIONING_SETTLEMENT_TRIGGER_KEY, 'open-interest')?.zodiacKey).toBe('open-interest')
    expect(resolveAnalysisProfileForTrigger(POSITIONING_SETTLEMENT_TRIGGER_KEY, analysisProfileTexts, 'open-interest'))
      .toMatchObject({ id: analysisProfilesByCategory.perpetualPosition.id })
  })
})
