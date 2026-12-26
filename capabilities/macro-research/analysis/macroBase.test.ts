import { describe, expect, it } from 'vitest'

import type {
  AnalysisCapabilityHooks,
  AnalysisRunContext,
  AnalysisValidateContext
} from '@platform/ai/analysis-run/contracts/hooks'
import {
  createAnalysisHookRegistry,
  mergeAnalysisHookSlots,
  selectAnalysisCapabilityHookBase
} from '@platform/ai/analysis-run/run/hookRegistry'
import {
  analysisProfileTexts,
  MARKET_ANALYSIS_ERROR_CODES,
  type AgentFact,
  type EvidenceSnapshot
} from '@capabilities/briefing/browser'
import { MARKET_ANALYSIS_CONTRACT_POLICY } from '@capabilities/shared-contracts'

import {
  buildMacroResearchPrompt,
  MACRO_RESEARCH_OUTPUT_CONTRACT,
  MACRO_RESEARCH_PROMPT_SYSTEM_RULES,
  MACRO_RESEARCH_PROMPT_VERSION,
  MACRO_RESEARCH_SKILL_VERSION,
  macroResearchReadableNames,
  matchMacroResearchTrigger,
  validateMacroResearchOutput
} from './macroBase'
import { macroResearchAnalysisHookContributions } from './hooks'
import { ustRatesProfile } from './ustRatesProfile'

const asOf = '2026-12-20T20:00:00.000Z'

const runContext = (overrides: Readonly<Record<string, unknown>> = {}): AnalysisRunContext => ({
  run: {
    id: 'mi-ar-1',
    analysisKind: 'market',
    triggerKey: 'schedule.macro.daily',
    moduleId: 'ust-rates',
    queuedAt: '2026-12-20T20:00:00.000Z',
    eventGroupId: 'mi-eg-1',
    ...overrides
  } as never,
  now: asOf,
  timeZone: 'Asia/Shanghai',
  getLanguage: async () => 'zh-CN'
})

const fact = (overrides: Partial<AgentFact> = {}): AgentFact => ({
  factId: 'mi-fact-btc-return',
  evidenceRefId: 'mi-ev-market-move',
  metric: 'price-return',
  domain: 'cross-asset',
  subject: 'BTC',
  value: 1,
  unit: 'percent',
  sourceId: 'source',
  sourceLabel: 'source',
  observedAt: '2026-12-20T00:00:00.000Z',
  asOf: '2026-12-20T00:00:00.000Z',
  freshness: 'fresh',
  confidence: 1,
  comparability: 'comparable',
  ...overrides
})

const snapshotOf = (facts: readonly AgentFact[] = [fact()]): EvidenceSnapshot => ({
  id: 'mi-es-1',
  schemaVersion: 3,
  eventGroupId: 'mi-eg-1',
  asOf,
  dataCutoff: asOf,
  snapshotHash: 'hash-1',
  profileId: 'market-analysis-v1',
  facts,
  missingDomains: [],
  caveats: [],
  evidenceRefs: facts.map(item => ({ evidenceRefId: item.evidenceRefId ?? 'missing' })),
  sourceHealth: [],
  createdAt: asOf,
  policyVersion: 'v1'
} as unknown as EvidenceSnapshot)

const validOutput = (): Record<string, unknown> => ({
  conclusion: {
    direction: 'bullish',
    summary: '宏观发布后，比特币出现可观察的短期反应。',
    change: '稳定币 1 日变化升至 +2.4 亿美元。',
    causalChain: '通胀低于预期 → 实际利率回落 → 风险偏好回升 → 因此短期偏多。',
    conditions: ['风险偏好回升持续一个交易日。'],
    macro: '美元走弱、美债收益率回落。',
    evidenceStrength: '支持证据来自最新成交与资金流。',
    dataGaps: []
  },
  knownFacts: [{ factId: 'mi-fact-btc-return', statement: '比特币在事件后十五分钟内发生变化。', evidenceRefIds: ['mi-ev-market-move'] }],
  transmissionHypotheses: [{ statement: '该反应可能与风险偏好变化相关。', evidenceRefIds: ['mi-ev-market-move'] }],
  marketReaction: [{ statement: 'BTC 价格出现短期变化。', factIds: ['mi-fact-btc-return'], evidenceRefIds: ['mi-ev-market-move'] }],
  supportingEvidence: [{ statement: '市场反应事实可见。', evidenceRefId: 'mi-ev-market-move' }],
  counterEvidence: [{ statement: '当前证据不足以确认因果关系。', evidenceRefId: 'mi-ev-market-move' }],
  scenarios: [{
    asset: 'BTC',
    horizon: '0-15m',
    baseCase: '维持条件式观察。',
    conditions: ['后续价格数据保持可比。'],
    invalidation: { kind: 'fact', factId: 'mi-fact-btc-return', relation: 'below', statement: '出现相反且可比的新事实。' },
    status: 'pending'
  }],
  directions: [
    { horizon: 'short', direction: 'bullish', rationale: '短期资金流转正。', confidence: 'medium', evidenceRefIds: ['mi-ev-market-move'] },
    { horizon: 'medium', direction: 'range', rationale: '中期缺少方向性资金。', confidence: 'low', evidenceRefIds: ['mi-ev-market-move'] },
    { horizon: 'long', direction: 'range', rationale: '长期证据不足，按区间对待。', confidence: 'low', evidenceRefIds: ['mi-ev-market-move'] }
  ],
  nextCatalysts: [{ statement: '关注下一次官方发布。', evidenceRefIds: ['mi-ev-market-move'] }],
  dataCaveats: ['相关性不代表因果关系。'],
  evidenceRefs: ['mi-ev-market-move']
})

const validateContextOf = (
  output: unknown,
  facts: readonly AgentFact[] = [fact()]
): AnalysisValidateContext => ({
  ...runContext(),
  snapshot: snapshotOf(facts),
  output
})

describe('macro-research base 钩子：触发认领', () => {
  it('认领两条精确信号键、每日宏观精确键与带 moduleId 的手动键', () => {
    for (const key of ['signal.ust-rates.curve-shift', 'signal.ust-rates.policy-path-repricing', 'schedule.macro.daily']) {
      expect(matchMacroResearchTrigger({ triggerKey: key })).toMatchObject({
        capabilityId: 'macro-research',
        analysisKind: 'market',
        analysisId: 'ust-rates',
        profileId: ustRatesProfile.id
      })
    }
    expect(matchMacroResearchTrigger({ triggerKey: 'manual.refresh', moduleId: 'ust-rates' })).toMatchObject({
      capabilityId: 'macro-research',
      analysisId: 'ust-rates',
      moduleId: 'ust-rates'
    })
    expect(matchMacroResearchTrigger({ triggerKey: 'manual.initial', moduleId: 'ust-rates' })).toMatchObject({
      analysisId: 'ust-rates'
    })
  })

  it('不认领别家触发与未登记的 ust-rates 信号规则', () => {
    expect(matchMacroResearchTrigger({ triggerKey: 'manual.refresh' })).toBeUndefined()
    expect(matchMacroResearchTrigger({ triggerKey: 'manual.refresh', moduleId: 'macro-calendar' })).toBeUndefined()
    expect(matchMacroResearchTrigger({ triggerKey: 'signal.ust-rates.other-rule' })).toBeUndefined()
    expect(matchMacroResearchTrigger({ triggerKey: 'signal.market-state.sharp-move', moduleId: 'market-state' })).toBeUndefined()
  })

  it('贡献对象里的 base 三项经注册表合并后可被调用', () => {
    const base: AnalysisCapabilityHooks = {
      capabilityId: 'macro-research',
      analysisKind: 'market',
      analysisId: 'ust-rates',
      matchTrigger: () => undefined,
      buildPrompt: async () => ({ promptVersion: 'v1', outputSchemaVersion: 3, sections: [] }),
      buildSnapshot: async () => snapshotOf(),
      validateOutput: () => ({ ok: true, output: {} })
    }
    const contribution = macroResearchAnalysisHookContributions[0]!
    expect(contribution.base).toMatchObject({
      matchTrigger: matchMacroResearchTrigger,
      buildPrompt: buildMacroResearchPrompt,
      validateOutput: validateMacroResearchOutput
    })
    const registry = createAnalysisHookRegistry()
    const selected = selectAnalysisCapabilityHookBase(base, contribution)
    registry.register(mergeAnalysisHookSlots({ ...base, ...selected }, contribution))
    expect(registry.resolve({ triggerKey: 'signal.ust-rates.curve-shift' })?.match).toMatchObject({
      capabilityId: 'macro-research',
      analysisId: 'ust-rates',
      profileId: 'ust-rates'
    })
  })
})

describe('macro-research base 钩子：题面与切片', () => {
  it('给出档位、导读、题面、切片、输出契约与可读名', async () => {
    const spec = await buildMacroResearchPrompt(runContext())
    expect(spec.profileId).toBe(ustRatesProfile.id)
    expect(spec.promptVersion).toBe(MACRO_RESEARCH_PROMPT_VERSION)
    expect(spec.skillVersion).toBe(MACRO_RESEARCH_SKILL_VERSION)
    expect(spec.outputSchemaVersion).toBe(3)
    expect(spec.outputContract).toBe(MACRO_RESEARCH_OUTPUT_CONTRACT)
    expect(spec.outputContract).toContain('领域扩展')
    expect(spec.outputContract).not.toContain('"knownFacts"')
    expect(spec.systemRules).toEqual(MACRO_RESEARCH_PROMPT_SYSTEM_RULES)
    expect(spec.systemRules?.some(rule => rule.includes('输入里有「政策与市场定价」事实'))).toBe(true)
    expect(spec.readableNames).toEqual(macroResearchReadableNames)
    expect(spec.readableNames?.metric?.['us-10y-yield']?.['zh-CN']).toBe('美债 10 年期收益率')

    const sections = Object.fromEntries((spec.sections ?? []).map(section => [section.id, section.text]))
    expect(Object.keys(sections).sort()).toEqual(['guide', 'profile', 'questions', 'slices'])
    // 导读正文直接取本能力 analysis/profiles/02-ust-rates-policy-path.md 的生成物（briefing 公开入口）。
    expect(sections.guide?.trim()).toBe(analysisProfileTexts['02-ust-rates-policy-path.md'].trim())
    expect(sections.profile).toContain('档位：ust-rates')
    expect(sections.profile).toContain((ustRatesProfile.dragonSectionOrder ?? []).join(' → '))
    expect(sections.questions).toContain('用一句话给判断')
    expect(sections.questions).toContain('conclusion:')
    // bbbf9317f 起 ust-rates 五问各有自己的切片读数（MACRO_READ_METRICS），slices 逐问列出指标。
    expect(sections.slices).toContain('- conclusion:')
    expect(sections.slices).toContain('us-10y-yield')
  })

  it('英文读者拿英文题面；schema 输出契约与共享校验策略同源', async () => {
    const spec = await buildMacroResearchPrompt({ ...runContext(), getLanguage: async () => 'en-US' })
    const sections = Object.fromEntries((spec.sections ?? []).map(section => [section.id, section.text]))
    expect(sections.questions).toContain('Give the call in one sentence')
    expect(spec.outputContract).toBe(MACRO_RESEARCH_OUTPUT_CONTRACT)
    expect(spec.outputContract).not.toContain('"transmissionHypotheses"')
    expect(spec.outputSchemaVersion).toBe(MARKET_ANALYSIS_CONTRACT_POLICY.outputSchemaVersion)
  })
})

describe('macro-research base 钩子：输出校验', () => {
  it('接受合格输出', async () => {
    const verdict = await validateMacroResearchOutput(validateContextOf(validOutput()))
    expect(verdict.ok).toBe(true)
  })

  it('缺顶层字段按平台形状骨架拒收', async () => {
    const broken = validOutput()
    delete (broken as Record<string, unknown>).knownFacts
    const verdict = await validateMacroResearchOutput(validateContextOf(broken))
    expect(verdict).toMatchObject({
      ok: false,
      errorCode: MARKET_ANALYSIS_ERROR_CODES.invalidOutputSchema
    })
  })

  it('政策路径概率存在但结论没写概率 → 领域规则拒收', async () => {
    const probabilityFact = fact({
      factId: 'mi-fact-policy-probability',
      evidenceRefId: 'mi-ev-policy',
      metric: 'policy-implied-probability',
      domain: 'macro',
      subject: 'hike-25',
      value: 71,
      observedAt: '2026-12-20T15:00:00.000Z',
      asOf: '2026-12-20T15:00:00.000Z',
      sourceId: 'policy-path-market',
      sourceLabel: 'policy-path-market'
    })
    const output = validOutput()
    ;(output.conclusion as Record<string, unknown>).macro = '政策与市场定价：目标区间维持。'
    const verdict = await validateMacroResearchOutput(validateContextOf(output, [fact(), probabilityFact]))
    expect(verdict).toMatchObject({
      ok: false,
      errorCode: MARKET_ANALYSIS_ERROR_CODES.missingEvidence,
      detailCode: 'policy-probability-absent'
    })
  })

  it('结论里出现快照没有的百分数 → 领域规则拒收', async () => {
    const probabilityFact = fact({
      factId: 'mi-fact-policy-probability',
      evidenceRefId: 'mi-ev-policy',
      metric: 'policy-implied-probability',
      domain: 'macro',
      subject: 'hike-25',
      value: 71,
      observedAt: '2026-12-20T15:00:00.000Z',
      asOf: '2026-12-20T15:00:00.000Z',
      sourceId: 'policy-path-market',
      sourceLabel: 'policy-path-market'
    })
    const output = validOutput()
    ;(output.conclusion as Record<string, unknown>).summary = '市场定价 71%，另有 12.3% 的涨幅未在快照出现。'
    ;(output.conclusion as Record<string, unknown>).macro = '政策与市场定价：市场定价 71%。'
    const verdict = await validateMacroResearchOutput(validateContextOf(output, [fact(), probabilityFact]))
    expect(verdict).toMatchObject({
      ok: false,
      errorCode: MARKET_ANALYSIS_ERROR_CODES.missingEvidence,
      detailCode: 'conclusion-percentage-not-in-snapshot'
    })
  })

  it('settleContent 为真时内容规则改记 contentNotes 并透传', async () => {
    const probabilityFact = fact({
      factId: 'mi-fact-policy-probability',
      evidenceRefId: 'mi-ev-policy',
      metric: 'policy-implied-probability',
      domain: 'macro',
      subject: 'hike-25',
      value: 71,
      observedAt: '2026-12-20T15:00:00.000Z',
      asOf: '2026-12-20T15:00:00.000Z',
      sourceId: 'policy-path-market',
      sourceLabel: 'policy-path-market'
    })
    const output = validOutput()
    ;(output.conclusion as Record<string, unknown>).macro = '政策与市场定价：目标区间维持。'
    const verdict = await validateMacroResearchOutput({
      ...validateContextOf(output, [fact(), probabilityFact]),
      settleContent: true
    })
    expect(verdict).toMatchObject({ ok: true })
    if (verdict.ok) {
      expect(verdict.contentNotes).toEqual([{ rule: 'policy-probability-citation', detail: 'policy-probability-absent' }])
    }
  })
})

describe('macro-research base 钩子：可选 postCard（观点卡）', () => {
  it('缺省不报错，合法 postCard 通过并保留在已校验输出里', async () => {
    const without = await validateMacroResearchOutput(validateContextOf(validOutput()))
    expect(without.ok).toBe(true)
    if (without.ok) expect((without.output as Record<string, unknown>).postCard).toBeUndefined()

    const output = validOutput()
    output.postCard = { text: '实际利率回落，风险资产短期偏多，管到下次 FOMC。' }
    const verdict = await validateMacroResearchOutput(validateContextOf(output))
    expect(verdict.ok).toBe(true)
    if (verdict.ok) {
      expect((verdict.output as Record<string, unknown>).postCard).toEqual({ text: '实际利率回落，风险资产短期偏多，管到下次 FOMC。' })
    }
  })

  it('空 postCard 按不送忽略，非字符串 / 非对象 / 多余键按形状拒', async () => {
    for (const empty of [{ text: '' }, { text: '   ' }, {}, null]) {
      const output = validOutput()
      output.postCard = empty
      const verdict = await validateMacroResearchOutput(validateContextOf(output))
      expect(verdict.ok).toBe(true)
      if (verdict.ok) expect((verdict.output as Record<string, unknown>).postCard).toBeUndefined()
    }
    for (const bad of ['一段文字', 42, { text: 123 }, { text: 'x', extra: true }, { body: 'x' }]) {
      const output = validOutput()
      output.postCard = bad
      const verdict = await validateMacroResearchOutput(validateContextOf(output))
      expect(verdict).toMatchObject({
        ok: false,
        errorCode: MARKET_ANALYSIS_ERROR_CODES.invalidOutputSchema,
        detailCode: 'shape:postCard'
      })
    }
  })

  it('输出契约写明可选 postCard 的形状与「存在=送、缺席=不送」', () => {
    expect(MACRO_RESEARCH_OUTPUT_CONTRACT).toContain('postCard')
    expect(MACRO_RESEARCH_OUTPUT_CONTRACT).toContain('不设字数')
  })
})
