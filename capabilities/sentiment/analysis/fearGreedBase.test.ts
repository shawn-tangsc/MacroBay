import { describe, expect, it } from 'vitest'

import type { AnalysisRunContext, AnalysisValidateContext } from '@platform/ai/analysis-run/contracts/hooks'
import { MARKET_ANALYSIS_ERROR_CODES } from '@capabilities/briefing/browser'

import {
  buildFearGreedPrompt,
  FEAR_GREED_OUTPUT_CONTRACT,
  FEAR_GREED_PROMPT_SYSTEM_RULES,
  FEAR_GREED_PROMPT_VERSION,
  FEAR_GREED_SKILL_VERSION,
  matchFearGreedTrigger,
  validateFearGreedOutput
} from './fearGreedBase'
import { fearGreedProfile } from './fearGreedProfile'

const contextOf = (overrides: Readonly<Record<string, unknown>> = {}): AnalysisRunContext => ({
  run: {
    id: 'mi-ar-1',
    analysisKind: 'market',
    triggerKey: 'signal.fear-greed.fear-greed-index-move',
    queuedAt: '2026-12-12T00:09:00.000Z',
    eventGroupId: 'mi-eg-1',
    ...overrides
  } as never,
  now: '2026-12-12T00:09:00.000Z',
  timeZone: 'Asia/Shanghai',
  getLanguage: async () => 'zh-CN'
})

describe('sentiment base matchTrigger', () => {
  it('认领 fear-greed 信号与带本模块 moduleId 的触发', () => {
    for (const triggerKey of ['signal.fear-greed.fear-greed-index-move', 'signal.fear-greed.skew-move']) {
      expect(matchFearGreedTrigger({ triggerKey })).toMatchObject({
        capabilityId: 'sentiment',
        analysisKind: 'market',
        analysisId: 'fear-greed',
        profileId: fearGreedProfile.id
      })
    }
    expect(matchFearGreedTrigger({ triggerKey: 'manual.refresh', moduleId: 'fear-greed' }))
      .toMatchObject({ capabilityId: 'sentiment', analysisId: 'fear-greed', moduleId: 'fear-greed' })
  })

  it('不认其它模块、无模块手动键与新闻键', () => {
    expect(matchFearGreedTrigger({ triggerKey: 'manual.refresh' })).toBeUndefined()
    expect(matchFearGreedTrigger({ triggerKey: 'manual.refresh', moduleId: 'market-state' })).toBeUndefined()
    expect(matchFearGreedTrigger({ triggerKey: 'signal.market-state.sharp-move', moduleId: 'market-state' })).toBeUndefined()
    expect(matchFearGreedTrigger({ triggerKey: 'schedule.asia.open' })).toBeUndefined()
    expect(matchFearGreedTrigger({ triggerKey: 'news.manual' })).toBeUndefined()
  })
})

describe('sentiment base buildPrompt', () => {
  it('给出档位/题面/切片/导读四段，版本与可读名表齐全', async () => {
    const spec = await buildFearGreedPrompt(contextOf())
    expect(spec.profileId).toBe(fearGreedProfile.id)
    expect(spec.promptVersion).toBe(FEAR_GREED_PROMPT_VERSION)
    expect(spec.skillVersion).toBe(FEAR_GREED_SKILL_VERSION)
    expect(spec.outputSchemaVersion).toBe(3)
    expect(spec.systemRules).toEqual(FEAR_GREED_PROMPT_SYSTEM_RULES)
    expect(spec.systemRules?.[0]).toContain('**权衡的形状是引用**')
    expect(spec.systemRules?.[spec.systemRules.length - 1]).toContain('分析顺序必须是')
    expect(spec.outputContract).toBe(FEAR_GREED_OUTPUT_CONTRACT)
    expect(spec.outputContract).toContain('领域扩展')
    expect(spec.outputContract).not.toContain('"knownFacts"')
    expect(spec.outputContract).not.toContain('"conclusion"')
    expect(spec.outputContract).not.toContain('"sessionPlan"')
    expect(spec.readableNames?.metric?.['fear-greed-index']?.['zh-CN']).toBe('恐惧与贪婪指数')

    const sections = Object.fromEntries((spec.sections ?? []).map(section => [section.id, section.text]))
    expect(Object.keys(sections)).toEqual(expect.arrayContaining(['guide', 'profile', 'questions', 'slices']))
    expect(sections.guide).toContain('恐惧与贪婪')
    expect(sections.profile).toContain('fear-greed')
    expect(sections.profile).toContain(FEAR_GREED_SKILL_VERSION)
    expect(sections.questions).toContain('六路证据一致吗')
    expect(sections.slices).toContain('option-skew-risk-reversal-points')
    expect(sections.slices).toContain('只许引用标的：BTC、ETH')
    expect(sections.slices).not.toContain('QQQUSDT')
  })

  it('英文读者拿英文题面与家族名', async () => {
    const spec = await buildFearGreedPrompt({ ...contextOf(), getLanguage: async () => 'en-US' })
    const sections = Object.fromEntries((spec.sections ?? []).map(section => [section.id, section.text]))
    expect(sections.questions).toContain('Do the six legs agree?')
    expect(sections.slices).toContain('the six evidence legs')
  })
})

function snapshot(): AnalysisValidateContext['snapshot'] {
  return {
    id: 'mi-es-1',
    schemaVersion: 3,
    eventGroupId: 'mi-eg-1',
    asOf: '2026-12-12T00:00:00.000Z',
    dataCutoff: '2026-12-12T00:00:00.000Z',
    snapshotHash: 'hash-1',
    profileId: fearGreedProfile.id,
    facts: [
      {
        factId: 'mi-fact-fg', evidenceRefId: 'mi-ev-fg', metric: 'fear-greed-index', value: 6, unit: 'score',
        domain: 'sentiment', subject: 'market', sourceId: 'alternative-fear-greed', sourceLabel: '恐惧贪婪',
        observedAt: '2026-12-12T00:00:00.000Z', asOf: '2026-12-12T00:00:00.000Z', freshness: 'fresh',
        confidence: 1, comparability: 'comparable'
      },
      {
        factId: 'mi-fact-price', evidenceRefId: 'mi-ev-price', metric: 'price-return-24h', value: 1, unit: 'percent',
        domain: 'cross-asset', subject: 'BTC', sourceId: 'coingecko', sourceLabel: 'CoinGecko',
        observedAt: '2026-12-12T00:00:00.000Z', asOf: '2026-12-12T00:00:00.000Z', freshness: 'fresh',
        confidence: 1, comparability: 'comparable'
      }
    ],
    missingDomains: [],
    caveats: [],
    evidenceRefs: [
      { evidenceRefId: 'mi-ev-fg', sourceId: 'alternative-fear-greed', sourceLabel: '恐惧贪婪', itemId: null, occurredAt: '2026-12-12T00:00:00.000Z', publishedAt: '2026-12-12T00:00:00.000Z', detectedAt: '2026-12-12T00:00:00.000Z', computedAt: null, visibleAt: '2026-12-12T00:00:00.000Z', excerptHash: 'hash' },
      { evidenceRefId: 'mi-ev-price', sourceId: 'coingecko', sourceLabel: 'CoinGecko', itemId: null, occurredAt: '2026-12-12T00:00:00.000Z', publishedAt: '2026-12-12T00:00:00.000Z', detectedAt: '2026-12-12T00:00:00.000Z', computedAt: null, visibleAt: '2026-12-12T00:00:00.000Z', excerptHash: 'hash' }
    ],
    sourceHealth: [],
    createdAt: '2026-12-12T00:00:00.000Z',
    policyVersion: 'v1'
  } as never
}

function validOutput() {
  return {
    conclusion: {
      direction: 'bullish' as const,
      summary: '恐惧与贪婪指数处于极度恐惧档，情绪读数尚未确认反转。',
      change: '稳定币 1 日变化升至 +2.4 亿美元。',
      causalChain: '情绪读数走低 → 风险偏好受压 → 短期偏多信号仍需价格确认。',
      conditions: ['风险偏好回升持续一个交易日。'],
      macro: '美元走弱、美债收益率回落。',
      evidenceStrength: '支持证据来自最新情绪与价格读数。',
      dataGaps: []
    },
    knownFacts: [{ factId: 'mi-fact-price', statement: '比特币在事件后十五分钟内发生变化。', evidenceRefIds: ['mi-ev-price'] }],
    transmissionHypotheses: [{ statement: '该反应可能与风险偏好变化相关。', evidenceRefIds: ['mi-ev-price'] }],
    marketReaction: [{ statement: 'BTC 价格出现短期变化。', factIds: ['mi-fact-price'], evidenceRefIds: ['mi-ev-price'] }],
    supportingEvidence: [{ statement: '市场反应事实可见。', evidenceRefId: 'mi-ev-price' }],
    counterEvidence: [{ statement: '当前证据不足以确认因果关系。', evidenceRefId: 'mi-ev-price' }],
    scenarios: [{
      asset: 'BTC',
      horizon: '0-15m',
      baseCase: '维持条件式观察。',
      conditions: ['后续价格数据保持可比。'],
      invalidation: { kind: 'fact', factId: 'mi-fact-price', relation: 'below', statement: '出现相反且可比的新事实。' },
      status: 'pending'
    }],
    directions: [
      { horizon: 'short', direction: 'bullish', rationale: '短期资金流转正。', confidence: 'medium', evidenceRefIds: ['mi-ev-price'] },
      { horizon: 'medium', direction: 'range', rationale: '中期缺少方向性资金。', confidence: 'low', evidenceRefIds: ['mi-ev-price'] },
      { horizon: 'long', direction: 'range', rationale: '长期证据不足，按区间对待。', confidence: 'low', evidenceRefIds: ['mi-ev-price'] }
    ],
    nextCatalysts: [{ statement: '关注下一次官方发布。', evidenceRefIds: ['mi-ev-price'] }],
    dataCaveats: ['相关性不代表因果关系。'],
    evidenceRefs: ['mi-ev-price']
  }
}

function validate(output: unknown): ReturnType<typeof validateFearGreedOutput> {
  return validateFearGreedOutput({
    ...contextOf(),
    snapshot: snapshot(),
    output
  } as AnalysisValidateContext)
}

describe('sentiment base validateOutput', () => {
  it('接受符合形状、引用与数字出处的输出', async () => {
    const result = await validate(validOutput())
    expect(result).toMatchObject({ ok: true })
  })

  it('缺顶层字段按平台形状拒', async () => {
    const { conclusion: _dropped, ...malformed } = validOutput()
    const result = await validate(malformed)
    expect(result).toMatchObject({
      ok: false,
      errorCode: MARKET_ANALYSIS_ERROR_CODES.invalidOutputSchema
    })
  })

  it('正文里的百分数在快照里找不到出处就拒', async () => {
    const output = validOutput()
    output.directions[0]!.rationale = '短期资金费率 12.34% 仍在高位，方向偏空。'
    await expect(validate(output)).resolves.toEqual({
      ok: false,
      errorCode: MARKET_ANALYSIS_ERROR_CODES.missingEvidence,
      detailCode: 'prose-number-not-in-snapshot',
      rule: 'prose-number-citation',
      detail: 'prose-number-not-in-snapshot'
    })
  })

  it('第二次校验 settleContent 透传：内容规则记 contentNotes、照常接受', async () => {
    const output = validOutput()
    output.directions[0]!.rationale = '短期资金费率 12.34% 仍在高位，方向偏空。'
    const result = await validateFearGreedOutput({
      ...contextOf(),
      snapshot: snapshot(),
      output,
      settleContent: true
    } as AnalysisValidateContext)
    expect(result).toMatchObject({
      ok: true,
      contentNotes: [{ rule: 'prose-number-citation' }]
    })
  })
})
