import { describe, expect, it } from 'vitest'

import type { AnalysisCapabilityHookBase, AnalysisRunContext } from '@platform/ai/analysis-run/contracts/hooks'
import { selectAnalysisCapabilityHookBase } from '@platform/ai/analysis-run/run/hookRegistry'

import { derivativesAnalysisHookContributions } from './hooks'
import {
  buildPositioningPrompt,
  matchPositioningTrigger,
  POSITIONING_PROMPT_VERSION,
  POSITIONING_SKILL_VERSION
} from './positioningBase'
import { positioningProfile } from './positioningProfile'

const contextOf = (overrides: Readonly<Record<string, unknown>> = {}): AnalysisRunContext => ({
  run: {
    id: 'mi-ar-1',
    analysisKind: 'market',
    triggerKey: 'signal.open-interest.oi-liquidation-proxy',
    queuedAt: '2026-12-20T04:00:00.000Z',
    eventGroupId: 'mi-eg-1',
    ...overrides
  } as never,
  now: '2026-12-20T04:00:00.000Z',
  timeZone: 'Asia/Shanghai',
  getLanguage: async () => 'zh-CN'
})

describe('derivatives base 钩子：触发认领', () => {
  it('两条身份各自认领自己的信号前缀与带模块的手动键', () => {
    expect(matchPositioningTrigger('open-interest', {
      triggerKey: 'signal.open-interest.oi-liquidation-proxy'
    })).toEqual({
      capabilityId: 'derivatives',
      analysisKind: 'market',
      analysisId: 'open-interest',
      profileId: positioningProfile.id
    })
    expect(matchPositioningTrigger('funding-rate', {
      triggerKey: 'signal.funding-rate.funding-sign-flip'
    })).toEqual({
      capabilityId: 'derivatives',
      analysisKind: 'market',
      analysisId: 'funding-rate',
      profileId: positioningProfile.id
    })
    expect(matchPositioningTrigger('open-interest', {
      triggerKey: 'manual.refresh',
      moduleId: 'open-interest'
    })).toMatchObject({ analysisId: 'open-interest', moduleId: 'open-interest' })
    expect(matchPositioningTrigger('funding-rate', {
      triggerKey: 'manual.initial',
      moduleId: 'funding-rate'
    })).toMatchObject({ analysisId: 'funding-rate', moduleId: 'funding-rate' })
  })

  it('不认领别的身份、无模块手动键、定时盘口与新闻键', () => {
    expect(matchPositioningTrigger('open-interest', { triggerKey: 'signal.funding-rate.funding-sign-flip' })).toBeUndefined()
    expect(matchPositioningTrigger('funding-rate', { triggerKey: 'signal.open-interest.oi-liquidation-proxy' })).toBeUndefined()
    expect(matchPositioningTrigger('open-interest', { triggerKey: 'manual.refresh' })).toBeUndefined()
    expect(matchPositioningTrigger('open-interest', { triggerKey: 'manual.refresh', moduleId: 'market-state' })).toBeUndefined()
    expect(matchPositioningTrigger('open-interest', { triggerKey: 'schedule.asia.open' })).toBeUndefined()
    expect(matchPositioningTrigger('funding-rate', { triggerKey: 'schedule.macro.daily' })).toBeUndefined()
    expect(matchPositioningTrigger('open-interest', { triggerKey: 'news.manual' })).toBeUndefined()
    expect(matchPositioningTrigger('open-interest', { triggerKey: 'news.manual', analysisKind: 'news' })).toBeUndefined()
    expect(matchPositioningTrigger('open-interest', { triggerKey: 'signal.market-state.sharp-move' })).toBeUndefined()
  })

  it('contributions 各自挂上自己的 matchTrigger 且没有越权交 buildSnapshot/validateOutput', () => {
    const byId = Object.fromEntries(derivativesAnalysisHookContributions.map(item => [item.analysisId, item]))
    expect(byId['open-interest']!.base?.matchTrigger?.({ triggerKey: 'signal.open-interest.x' })).toMatchObject({ analysisId: 'open-interest' })
    expect(byId['funding-rate']!.base?.matchTrigger?.({ triggerKey: 'signal.funding-rate.x' })).toMatchObject({ analysisId: 'funding-rate' })
    for (const contribution of derivativesAnalysisHookContributions) {
      expect(contribution.base?.buildPrompt).toBe(buildPositioningPrompt)
      expect(Object.prototype.hasOwnProperty.call(contribution.base ?? {}, 'buildSnapshot')).toBe(false)
      expect(Object.prototype.hasOwnProperty.call(contribution.base ?? {}, 'validateOutput')).toBe(false)
    }
  })

  it('selectAnalysisCapabilityHookBase 只按方法覆盖，缺的方法仍走产品兜底', () => {
    const fallback: AnalysisCapabilityHookBase = {
      matchTrigger: () => undefined,
      buildPrompt: async () => ({ promptVersion: 'fallback', outputSchemaVersion: 3, sections: [] }),
      buildSnapshot: async () => ({ id: 'fallback-snapshot' } as never),
      validateOutput: () => ({ ok: true, output: {} })
    }
    const contribution = derivativesAnalysisHookContributions[0]!
    const selected = selectAnalysisCapabilityHookBase(fallback, contribution)
    expect(selected.matchTrigger({ triggerKey: 'signal.open-interest.x' })).toMatchObject({ analysisId: 'open-interest' })
    expect(selected.buildPrompt).toBe(buildPositioningPrompt)
    expect(selected.buildSnapshot).toBe(fallback.buildSnapshot)
    expect(selected.validateOutput).toBe(fallback.validateOutput)
  })
})

describe('derivatives base 钩子：提示词材料', () => {
  it('给全档位/题面/切片/领域规则四段与版本、契约、可读名', async () => {
    const spec = await buildPositioningPrompt(contextOf())
    expect(spec.profileId).toBe(positioningProfile.id)
    expect(spec.promptVersion).toBe(POSITIONING_PROMPT_VERSION)
    expect(spec.promptVersion).toBe('06-positioning@1')
    expect(spec.skillVersion).toBe(POSITIONING_SKILL_VERSION)
    expect(spec.skillVersion).toBe('positioning-skill-v1')
    expect(spec.outputSchemaVersion).toBe(3)
    expect(spec.outputContract).toContain('"sessionPlan"')
    expect(spec.readableNames?.metric?.['funding-rate-percent']?.['zh-CN']).toBe('资金费率')

    const sections = Object.fromEntries((spec.sections ?? []).map(section => [section.id, section.text]))
    expect(Object.keys(sections)).toEqual(expect.arrayContaining(['profile', 'questions', 'slices', 'rules']))
    expect(sections.profile).toContain('positioning')
    expect(sections.questions).toContain('近 24 小时')
    expect(sections.questions).toContain('大户持仓比')
    expect(sections.questions).toContain('资金费率')
    expect(sections.questions).toContain('下一次结算')
    expect(sections.slices).toContain('open-interest-change-24h-pct')
    expect(sections.slices).toContain('long-short-ratio-top-position')
    expect(sections.slices).toContain('只许引用标的：BTC、ETH')
    expect(sections.slices).toContain('funding-rate-percent')
    expect(sections.slices).toContain('fear-greed-band')
    expect(sections.slices).toContain('（不带新读数）')
    expect(sections.rules).toContain('必答三问')
    expect(sections.rules).toContain('杠杆在加还是在去')
  })

  it('英文读者拿英文题面', async () => {
    const spec = await buildPositioningPrompt({
      ...contextOf(),
      getLanguage: async () => 'en-US'
    })
    const sections = Object.fromEntries((spec.sections ?? []).map(section => [section.id, section.text]))
    expect(sections.questions).toContain('Over the last 24 hours')
    expect(sections.questions).toContain('top-trader position ratio')
  })
})
