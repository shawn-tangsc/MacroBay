import { describe, expect, it } from 'vitest'

import type { AnalysisRunContext } from '@platform/ai/analysis-run/contracts/hooks'

import { buildSessionOpenPrompt, matchSessionOpenTrigger } from './sessionOpenBase'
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

  it('给出档位/题面/切片/盘口常态四段提示词材料，输出版本与契约齐全', async () => {
    const spec = await buildSessionOpenPrompt(contextOf())
    expect(spec.profileId).toBe(sessionOpenProfile.id)
    expect(spec.promptVersion).toBe('09-session-open@1')
    expect(spec.skillVersion).toBe('session-open-skill-v1')
    expect(spec.outputSchemaVersion).toBe(3)
    expect(spec.systemRules).toContain(analysisSessionPromptRules)
    expect(spec.outputContract).toContain('"sessionPlan"')
    expect(spec.readableNames?.term?.['asia']?.['zh-CN']).toBe('亚洲盘')

    const sections = Object.fromEntries((spec.sections ?? []).map(section => [section.id, section.text]))
    expect(Object.keys(sections)).toEqual(expect.arrayContaining(['profile', 'questions', 'slices', 'session']))
    expect(sections.questions).toContain('过去 8 小时这一盘是怎么走的')
    expect(sections.slices).toContain('price-return-8h')
    expect(sections.slices).toContain('scheduled-at')
    expect(sections.session).toContain('亚洲盘')
    expect(sections.session).toContain('迟到补跑')
    expect(sections.profile).toContain('session-open')
  })

  it('英文读者拿英文题面；手动跑没有盘口常态块', async () => {
    const spec = await buildSessionOpenPrompt({
      ...contextOf({ triggerKey: 'manual.refresh', queuedAt: '2026-10-14T00:09:00.000Z' }),
      getLanguage: async () => 'en-US'
    })
    const sections = Object.fromEntries((spec.sections ?? []).map(section => [section.id, section.text]))
    expect(sections.questions).toContain('How did the last 8 hours go?')
    expect(sections).not.toHaveProperty('session')
  })
})
