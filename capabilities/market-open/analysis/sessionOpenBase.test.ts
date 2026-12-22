import { describe, expect, it } from 'vitest'

import type { AnalysisRunContext } from '@platform/ai/analysis-run/contracts/hooks'
import { analysisProfileTexts } from '@capabilities/briefing/browser'

import {
  MARKET_OPEN_OUTPUT_CONTRACT,
  MARKET_OPEN_PROMPT_SYSTEM_RULES,
  buildSessionOpenPrompt,
  matchSessionOpenTrigger
} from './sessionOpenBase'
import { analysisSessionPromptRules } from './sessionOpenContext'
import { sessionOpenProfile } from './sessionOpenProfile'

const contextOf = (overrides: Readonly<Record<string, unknown>> = {}): AnalysisRunContext => ({
  run: {
    id: 'mi-ar-1',
    analysisKind: 'market',
    triggerKey: 'schedule.asia.open',
    queuedAt: '2026-10-14T00:09:00.000Z',
    eventGroupId: 'mi-eg-1',
    ...overrides
  } as never,
  now: '2026-10-14T00:09:00.000Z',
  timeZone: 'Asia/Shanghai',
  getLanguage: async () => 'zh-CN'
})

describe('market-open base 钩子：触发认领与提示词', () => {
  it('只认领三场开盘与无模块手动键', () => {
    for (const key of ['schedule.asia.open', 'schedule.europe.open', 'schedule.us.open']) {
      expect(matchSessionOpenTrigger({ triggerKey: key })).toMatchObject({
        capabilityId: 'market-open',
        analysisKind: 'market',
        analysisId: 'session-open',
        profileId: sessionOpenProfile.id
      })
    }
    expect(matchSessionOpenTrigger({ triggerKey: 'manual.refresh' })).toMatchObject({ analysisId: 'session-open' })
    expect(matchSessionOpenTrigger({ triggerKey: 'manual.initial', moduleId: null })).toMatchObject({ analysisId: 'session-open' })
    // 带模块的手动键归别的能力；日历/新闻/每日宏观不归盘口。
    expect(matchSessionOpenTrigger({ triggerKey: 'manual.refresh', moduleId: 'market-state' })).toBeUndefined()
    expect(matchSessionOpenTrigger({ triggerKey: 'calendar.refresh' })).toBeUndefined()
    expect(matchSessionOpenTrigger({ triggerKey: 'schedule.macro.daily' })).toBeUndefined()
    expect(matchSessionOpenTrigger({ triggerKey: 'signal.market-state.sharp-move', moduleId: 'market-state' })).toBeUndefined()
    expect(matchSessionOpenTrigger({ triggerKey: 'news.manual' })).toBeUndefined()
  })

  it('给出导读/档位/题面/切片四段提示词材料，输出版本与领域契约扩展齐全', async () => {
    const spec = await buildSessionOpenPrompt(contextOf())
    expect(spec.profileId).toBe(sessionOpenProfile.id)
    expect(spec.promptVersion).toBe('09-session-open@1')
    expect(spec.skillVersion).toBe('session-open-skill-v1')
    expect(spec.outputSchemaVersion).toBe(3)
    expect(spec.systemRules).toEqual([...MARKET_OPEN_PROMPT_SYSTEM_RULES, analysisSessionPromptRules])
    expect(spec.outputContract).toBe(MARKET_OPEN_OUTPUT_CONTRACT)
    expect(spec.outputContract).toContain('领域扩展')
    expect(spec.outputContract).not.toContain('"knownFacts"')
    expect(spec.outputContract).not.toContain('"transmissionHypotheses"')
    expect(spec.outputContract).not.toContain('"evidenceRefs"')
    expect(spec.readableNames?.term?.['asia']?.['zh-CN']).toBe('亚洲盘')

    const sections = Object.fromEntries((spec.sections ?? []).map(section => [section.id, section.text]))
    expect(Object.keys(sections)).toEqual(['guide', 'profile', 'questions', 'slices'])
    expect(sections.guide).toBe(analysisProfileTexts['09-session-open.md'])
    expect(sections.guide).toContain('定时盘口')
    expect(sections.questions).toContain('过去 8 小时这一盘是怎么走的')
    expect(sections.slices).toContain('price-return-8h')
    expect(sections.slices).toContain('scheduled-at')
    expect(sections.profile).toContain('session-open')
  })

  it('英文读者拿英文题面；手动跑不挂盘口先验规则', async () => {
    const spec = await buildSessionOpenPrompt({
      ...contextOf({ triggerKey: 'manual.refresh', queuedAt: '2026-10-14T00:09:00.000Z' }),
      getLanguage: async () => 'en-US'
    })
    const sections = Object.fromEntries((spec.sections ?? []).map(section => [section.id, section.text]))
    expect(sections.questions).toContain('How did the last 8 hours go?')
    expect(sections).not.toHaveProperty('session')
    expect(spec.systemRules).toEqual(MARKET_OPEN_PROMPT_SYSTEM_RULES)
    expect(spec.systemRules).not.toContain(analysisSessionPromptRules)
  })
})
