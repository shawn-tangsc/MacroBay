import { describe, expect, it } from 'vitest'

import type { AnalysisRunContext, AnalysisTriggerInput } from '@platform/ai/analysis-run/contracts/hooks'

import { CAPITAL_OUTPUT_CONTRACT, buildCapitalPrompt, matchCapitalTrigger } from './capitalBase'
import { capitalProfile } from './capitalProfile'

const contextOf = (overrides: Readonly<Record<string, unknown>> = {}): AnalysisRunContext => ({
  run: {
    id: 'mi-ar-1',
    analysisKind: 'market',
    triggerKey: 'signal.capital.stablecoin-flow-7d',
    queuedAt: '2026-12-01T00:00:00.000Z',
    eventGroupId: 'mi-eg-1',
    ...overrides
  } as never,
  now: '2026-12-01T00:00:00.000Z',
  timeZone: 'Asia/Shanghai',
  getLanguage: async () => 'zh-CN'
})

describe('funds-ledger base 钩子：触发认领', () => {
  it('认领稳定币与 ETF 两个触发前缀及带模块的手动键', () => {
    for (const input of [
      { triggerKey: 'signal.capital.stablecoin-flow-7d' },
      { triggerKey: 'signal.capital.stablecoin-daily-arrival', moduleId: 'capital' },
      { triggerKey: 'signal.etf-flows.etf-flow-anomaly' },
      { triggerKey: 'manual.refresh', moduleId: 'capital' },
      { triggerKey: 'manual.initial', moduleId: 'etf-flows' }
    ] satisfies AnalysisTriggerInput[]) {
      expect(matchCapitalTrigger(input)).toMatchObject({
        capabilityId: 'funds-ledger',
        analysisKind: 'market',
        analysisId: 'capital',
        profileId: capitalProfile.id
      })
    }
  })

  it('不认别的能力的触发键与新闻触发', () => {
    expect(matchCapitalTrigger({ triggerKey: 'signal.market-state.sharp-move', moduleId: 'market-state' })).toBeUndefined()
    expect(matchCapitalTrigger({ triggerKey: 'schedule.asia.open' })).toBeUndefined()
    expect(matchCapitalTrigger({ triggerKey: 'calendar.refresh' })).toBeUndefined()
    expect(matchCapitalTrigger({ triggerKey: 'manual.refresh', moduleId: 'ust-rates' })).toBeUndefined()
    expect(matchCapitalTrigger({ triggerKey: 'news.manual', analysisKind: 'news' })).toBeUndefined()
    expect(matchCapitalTrigger({ triggerKey: 'signal.capital.stablecoin-flow-7d', analysisKind: 'news' })).toBeUndefined()
  })
})

describe('funds-ledger base 钩子：提示词材料', () => {
  it('给出档位/题面/切片/领域规则四段，版本与输出契约齐全', async () => {
    const spec = await buildCapitalPrompt(contextOf())
    expect(spec.profileId).toBe(capitalProfile.id)
    expect(spec.promptVersion).toBe('capital-v1')
    expect(spec.skillVersion).toBe('funds-skill-v1')
    expect(spec.outputSchemaVersion).toBe(3)
    expect(spec.outputContract).toBe(CAPITAL_OUTPUT_CONTRACT)
    expect(spec.outputContract).toContain('divergences')
    expect(spec.outputContract).not.toContain('"knownFacts"')
    expect(spec.outputContract).not.toContain('"conclusion"')
    expect(spec.readableNames?.metric?.['etf-net-flow-20d-usd']?.['zh-CN']).toBe('ETF 20 日累计净流入')

    const sections = Object.fromEntries((spec.sections ?? []).map(section => [section.id, section.text]))
    expect(Object.keys(sections)).toEqual(expect.arrayContaining(['guide', 'profile', 'questions', 'slices']))
    expect(sections.guide).toContain('资金面 · 分析对象')
    expect(sections.profile).toContain('capital')
    expect(sections.questions).toContain('钱在进还是在出')
    expect(sections.questions).toContain('稳定币 7 日与 30 日变化')
    expect(sections.slices).toContain('etf-net-flow-3d-usd')
    expect(sections.slices).toContain('divergence-flows-price')
    // 领域规则：切前旧 system 的原文段落（逐字照搬，平台按旧槽位放回）。
    expect(spec.systemRules?.join('\n')).toContain('**权衡的形状是引用**')
    expect(spec.systemRules?.join('\n')).toContain('**marketReaction 只写「价格怎么反应」**')
    expect(spec.systemRules?.join('\n')).toContain('nextCatalysts 每条若指向')
    expect(spec.systemRules?.join('\n')).toContain('分析顺序必须是')
    expect(spec.systemRules?.join('\n')).toContain('顶层 `divergences`')
    expect(spec.systemRules?.some(rule => rule.includes('analysisProseDirective'))).toBe(false)
  })

  it('英文读者拿英文题面，step 领域规则仍随本次运行输出', async () => {
    const spec = await buildCapitalPrompt({
      ...contextOf(),
      getLanguage: async () => 'en-US'
    })
    const sections = Object.fromEntries((spec.sections ?? []).map(section => [section.id, section.text]))
    expect(sections.questions).toContain('Is money coming in or going out?')
    expect(sections.questions).not.toContain('钱在进还是在出')
    expect(spec.systemRules?.length).toBeGreaterThan(0)
  })

  it('ETF 净流触发拿 05-etf-flows 导读，稳定币触发拿 04-capital 导读', async () => {
    const capital = await buildCapitalPrompt(contextOf())
    const etf = await buildCapitalPrompt({
      ...contextOf(),
      run: {
        ...contextOf().run,
        triggerKey: 'signal.etf-flows.etf-flow-anomaly',
        moduleId: 'etf-flows'
      } as never
    })
    const guideOf = (spec: Awaited<ReturnType<typeof buildCapitalPrompt>>): string =>
      spec.sections.find(section => section.id === 'guide')?.text ?? ''
    expect(guideOf(capital)).toContain('资金面 · 分析对象')
    expect(guideOf(etf)).toContain('市场资金流 · 分析对象')
  })
})
