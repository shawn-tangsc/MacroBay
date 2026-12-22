import { describe, expect, it } from 'vitest'

import type { AnalysisRunContext } from '@platform/ai/analysis-run/contracts/hooks'

import { eventWatchAnalysisHookContributions } from './hooks'
import {
  buildCalendarEventPrompt,
  CALENDAR_EVENT_OUTPUT_CONTRACT,
  CALENDAR_EVENT_PROMPT_SYSTEM_RULES,
  CALENDAR_EVENT_PROMPT_VERSION,
  CALENDAR_EVENT_SKILL_VERSION,
  matchCalendarEventTrigger
} from './calendarBase'
import { calendarEventNarrativeSectionLabels, calendarEventProfile } from './calendarProfile'

const contextOf = (overrides: Readonly<Record<string, unknown>> = {}): AnalysisRunContext => ({
  run: {
    id: 'mi-ar-1',
    analysisKind: 'market',
    triggerKey: 'signal.macro-calendar.release-initial',
    moduleId: 'macro-calendar',
    triggerEventKey: 'US.CPI.RELEASE.2026-M08',
    queuedAt: '2026-12-10T13:30:00.000Z',
    eventGroupId: 'mi-eg-1',
    ...overrides
  } as never,
  now: '2026-12-10T13:31:00.000Z',
  timeZone: 'Asia/Shanghai',
  getLanguage: async () => 'zh-CN'
})

describe('event-watch base 钩子：日历发布档的触发认领与提示词', () => {
  it('认领日历刷新、日历发布信号与带 macro-calendar 模块的手动键', () => {
    for (const input of [
      { triggerKey: 'calendar.refresh' },
      { triggerKey: 'signal.macro-calendar.release-initial' },
      { triggerKey: 'signal.macro-calendar.release-review', moduleId: 'macro-calendar' },
      { triggerKey: 'manual.initial', moduleId: 'macro-calendar' }
    ]) {
      expect(matchCalendarEventTrigger(input)).toMatchObject({
        capabilityId: 'event-watch',
        analysisKind: 'market',
        analysisId: 'macro-calendar',
        profileId: calendarEventProfile.id
      })
    }
  })

  it('不认领别的档位、盘口、新闻与不带模块的手动键', () => {
    expect(matchCalendarEventTrigger({ triggerKey: 'signal.ust-rates.curve-shift', moduleId: 'ust-rates' })).toBeUndefined()
    expect(matchCalendarEventTrigger({ triggerKey: 'signal.market-state.range-break-btc', moduleId: 'market-state' })).toBeUndefined()
    expect(matchCalendarEventTrigger({ triggerKey: 'schedule.asia.open' })).toBeUndefined()
    expect(matchCalendarEventTrigger({ triggerKey: 'schedule.macro.daily' })).toBeUndefined()
    expect(matchCalendarEventTrigger({ triggerKey: 'manual.refresh' })).toBeUndefined()
    expect(matchCalendarEventTrigger({ triggerKey: 'news.manual' })).toBeUndefined()
    expect(matchCalendarEventTrigger({ triggerKey: 'calendar.refresh', analysisKind: 'news' })).toBeUndefined()
  })

  it('给出档位/题面/切片/领域规则四段材料，版本、契约与可读名齐全', async () => {
    const spec = await buildCalendarEventPrompt(contextOf())
    expect(spec.profileId).toBe('calendar-event')
    expect(spec.promptVersion).toBe(CALENDAR_EVENT_PROMPT_VERSION)
    expect(spec.skillVersion).toBe(CALENDAR_EVENT_SKILL_VERSION)
    expect(spec.outputSchemaVersion).toBe(3)
    expect(spec.systemRules).toEqual(CALENDAR_EVENT_PROMPT_SYSTEM_RULES)
    expect(spec.systemRules).toHaveLength(4)
    expect(spec.systemRules?.[0]).toMatch(/^\*\*权衡的形状是引用\*\*/)
    expect(spec.systemRules?.[1]).toMatch(/^\*\*marketReaction 只写/)
    expect(spec.systemRules?.[2]).toMatch(/^nextCatalysts 每条若指向/)
    expect(spec.systemRules?.[3]).toMatch(/^分析顺序必须是/)
    expect(spec.outputContract).toBe(CALENDAR_EVENT_OUTPUT_CONTRACT)
    expect(spec.outputContract).toContain('领域扩展')
    expect(spec.outputContract).not.toContain('"knownFacts"')
    expect(spec.outputContract).not.toContain('"conclusion"')
    expect(spec.outputContract).not.toContain('"evidenceRefs"')
    expect(spec.readableNames?.metric?.['actual']?.['zh-CN']).toBe('实际值')
    expect(spec.readableNames?.eventName?.['cpi']?.['zh-CN']).toBe('消费者物价指数（CPI）')
    expect(spec.readableNames?.caveat?.['macro-calendar-unavailable']?.['zh-CN']).toBe('经济日历不可用')

    const sections = Object.fromEntries((spec.sections ?? []).map(section => [section.id, section.text]))
    expect(Object.keys(sections).sort()).toEqual(['guide', 'profile', 'questions', 'slices'])
    expect(sections.guide).toContain('日历发布')
    expect(sections.questions).toContain('这场发布是什么')
    expect(sections.slices).toContain('event-name')
    expect(sections.slices).toContain('us-10y-yield')
    expect(sections.slices).toContain('policy-implied-probability')
    expect(sections.slices).toContain('price-return-15m')
    expect(sections.profile).toContain('calendar-event')
  })

  it('英文读者拿英文题面，领域规则不随语言变', async () => {
    const spec = await buildCalendarEventPrompt({
      ...contextOf(),
      getLanguage: async () => 'en-US'
    })
    const sections = Object.fromEntries((spec.sections ?? []).map(section => [section.id, section.text]))
    expect(sections.questions).toContain('What was released?')
    expect(sections.questions).not.toContain('这场发布是什么')
  })

  it('钩子贡献把两项已实现方法挂到 base 上', () => {
    const contribution = eventWatchAnalysisHookContributions[0]!
    expect(contribution.base?.matchTrigger).toBe(matchCalendarEventTrigger)
    expect(contribution.base?.buildPrompt).toBe(buildCalendarEventPrompt)
  })

  it('日历档四段标题已归本包，与产品切前同字', () => {
    expect(calendarEventNarrativeSectionLabels['zh-CN']).toEqual({
      previous: '这场发布', judgement: '关键变量', expectation: '传导与定价', plan: '情景与动作'
    })
    expect(calendarEventNarrativeSectionLabels['en-US']).toEqual({
      previous: 'This release', judgement: 'Key variables', expectation: 'Transmission and pricing', plan: 'Scenarios and what to do'
    })
  })
})
