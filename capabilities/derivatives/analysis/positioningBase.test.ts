import { describe, expect, it } from 'vitest'

import type {
  AnalysisCapabilityHookBase,
  AnalysisRunContext,
  AnalysisValidateContext
} from '@platform/ai/analysis-run/contracts/hooks'
import { selectAnalysisCapabilityHookBase } from '@platform/ai/analysis-run/run/hookRegistry'
import { MARKET_ANALYSIS_ERROR_CODES } from '@capabilities/briefing/browser'

import { derivativesAnalysisHookContributions } from './hooks'
import {
  POSITIONING_OUTPUT_CONTRACT,
  buildPositioningPrompt,
  matchPositioningTrigger,
  POSITIONING_PROMPT_VERSION,
  POSITIONING_SKILL_VERSION,
  validatePositioningOutput
} from './positioningBase'
import { positioningProfile } from './positioningProfile'
import { buildPositioningSnapshot } from './positioningSnapshot'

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

  it('contributions 各自挂齐 matchTrigger/buildPrompt/buildSnapshot/validateOutput', () => {
    const byId = Object.fromEntries(derivativesAnalysisHookContributions.map(item => [item.analysisId, item]))
    expect(byId['open-interest']!.base?.matchTrigger?.({ triggerKey: 'signal.open-interest.x' })).toMatchObject({ analysisId: 'open-interest' })
    expect(byId['funding-rate']!.base?.matchTrigger?.({ triggerKey: 'signal.funding-rate.x' })).toMatchObject({ analysisId: 'funding-rate' })
    for (const contribution of derivativesAnalysisHookContributions) {
      expect(contribution.base?.buildPrompt).toBe(buildPositioningPrompt)
      expect(contribution.base?.buildSnapshot).toBe(buildPositioningSnapshot)
      expect(contribution.base?.validateOutput).toBe(validatePositioningOutput)
    }
  })

  it('selectAnalysisCapabilityHookBase 只按方法覆盖，已交的 buildSnapshot 覆盖产品兜底', () => {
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
    expect(selected.validateOutput).toBe(validatePositioningOutput)
    expect(selected.buildSnapshot).toBe(buildPositioningSnapshot)
  })
})

describe('derivatives base 钩子：提示词材料', () => {
  it('给全档位/题面/切片/领域规则四段与版本、契约、可读名', async () => {
    const spec = await buildPositioningPrompt(contextOf())
    expect(spec.profileId).toBe(positioningProfile.id)
    expect(spec.promptVersion).toBe(POSITIONING_PROMPT_VERSION)
    expect(spec.promptVersion).toBe('06-positioning@2')
    expect(spec.skillVersion).toBe(POSITIONING_SKILL_VERSION)
    expect(spec.skillVersion).toBe('positioning-skill-v2')
    expect(spec.outputSchemaVersion).toBe(3)
    // §4.1.15：outputContract 只交领域扩展，不再复制平台整份 schema 骨架。
    expect(spec.outputContract).toBe(POSITIONING_OUTPUT_CONTRACT)
    expect(spec.outputContract).toContain('领域扩展')
    expect(spec.outputContract).not.toContain('"knownFacts"')
    expect(spec.outputContract).not.toContain('"conclusion"')
    expect(spec.outputContract).toContain('三问单段')
    expect(spec.outputContract).toContain('divergences')
    expect(spec.systemRules?.join('\n')).toContain('动作句')
    expect(spec.readableNames?.metric?.['funding-rate-percent']?.['zh-CN']).toBe('资金费率')

    const sections = Object.fromEntries((spec.sections ?? []).map(section => [section.id, section.text]))
    expect(Object.keys(sections)).toEqual(expect.arrayContaining(['guide', 'profile', 'questions', 'slices']))
    expect(sections.guide).toContain('先想清楚三问')
    expect(sections.profile).toContain('positioning')
    expect(sections.questions).toContain('仓位在说什么')
    expect(sections.questions).toContain('大户持仓比')
    expect(sections.questions).toContain('资金费率')
    expect(sections.questions).toContain('下一次资金费率结算')
    expect(sections.questions).toContain('- postCard: 可选观点卡问')
    expect(sections.questions).toContain('六条同时满足才送')
    expect(sections.profile).toContain('可选 postCard')
    expect(sections.slices).toContain('open-interest-change-24h-pct')
    expect(sections.slices).toContain('long-short-ratio-top-position')
    expect(sections.slices).toContain('只许引用标的：BTC、ETH')
    expect(sections.slices).toContain('funding-rate-percent')
    expect(sections.slices).not.toContain('fear-greed-band')
    expect(sections.slices).not.toContain('transmission')
    expect(sections.slices).toContain('（不带新读数）')
    expect(sections.slices).toContain('- postCard: （不带新读数）')
    expect(sections.guide).toContain('先想清楚三问')
    expect(sections.guide).toContain('report')
  })

  it('英文读者拿英文题面', async () => {
    const spec = await buildPositioningPrompt({
      ...contextOf(),
      getLanguage: async () => 'en-US'
    })
    const sections = Object.fromEntries((spec.sections ?? []).map(section => [section.id, section.text]))
    expect(sections.questions).toContain('Question 1 (internal, never shown)')
    expect(sections.questions).toContain('top-trader position ratio')
    expect(sections.questions).toContain('Optional view-card question')
  })
})

function snapshot() {
  return {
    id: 'mi-snapshot-1',
    schemaVersion: 3,
    eventGroupId: 'mi-eg-1',
    asOf: '2026-12-20T00:00:00.000Z',
    dataCutoff: '2026-12-20T00:00:00.000Z',
    snapshotHash: 'hash-1',
    profileId: positioningProfile.id,
    facts: [
      {
        factId: 'mi-fact-oi', evidenceRefId: 'mi-ev-oi', metric: 'open-interest-change-24h-pct', value: 1.66, unit: 'percent',
        domain: 'derivatives', subject: 'BTC', sourceId: 'binance-futures-positioning', sourceLabel: 'Binance',
        observedAt: '2026-12-20T00:00:00.000Z', asOf: '2026-12-20T00:00:00.000Z', freshness: 'fresh',
        confidence: 1, comparability: 'comparable'
      },
      {
        factId: 'mi-fact-funding', evidenceRefId: 'mi-ev-funding', metric: 'funding-rate-percent', value: 0.000178, unit: 'percent',
        domain: 'derivatives', subject: 'BTC', sourceId: 'binance-futures-positioning', sourceLabel: 'Binance',
        observedAt: '2026-12-20T00:00:00.000Z', asOf: '2026-12-20T00:00:00.000Z', freshness: 'fresh',
        confidence: 1, comparability: 'comparable'
      },
      {
        factId: 'mi-fact-price', evidenceRefId: 'mi-ev-price', metric: 'price-return-24h', value: 3.7, unit: 'percent',
        domain: 'cross-asset', subject: 'BTC', sourceId: 'coingecko', sourceLabel: 'CoinGecko',
        observedAt: '2026-12-20T00:00:00.000Z', asOf: '2026-12-20T00:00:00.000Z', freshness: 'fresh',
        confidence: 1, comparability: 'comparable'
      }
    ],
    missingDomains: [],
    caveats: [],
    evidenceRefs: [
      { evidenceRefId: 'mi-ev-oi', sourceId: 'binance-futures-positioning', sourceLabel: 'Binance', itemId: null, occurredAt: '2026-12-20T00:00:00.000Z', publishedAt: '2026-12-20T00:00:00.000Z', detectedAt: '2026-12-20T00:00:00.000Z', computedAt: null, visibleAt: '2026-12-20T00:00:00.000Z', excerptHash: 'hash' },
      { evidenceRefId: 'mi-ev-funding', sourceId: 'binance-futures-positioning', sourceLabel: 'Binance', itemId: null, occurredAt: '2026-12-20T00:00:00.000Z', publishedAt: '2026-12-20T00:00:00.000Z', detectedAt: '2026-12-20T00:00:00.000Z', computedAt: null, visibleAt: '2026-12-20T00:00:00.000Z', excerptHash: 'hash' },
      { evidenceRefId: 'mi-ev-price', sourceId: 'coingecko', sourceLabel: 'CoinGecko', itemId: null, occurredAt: '2026-12-20T00:00:00.000Z', publishedAt: '2026-12-20T00:00:00.000Z', detectedAt: '2026-12-20T00:00:00.000Z', computedAt: null, visibleAt: '2026-12-20T00:00:00.000Z', excerptHash: 'hash' }
    ],
    sourceHealth: [],
    createdAt: '2026-12-20T00:00:00.000Z',
    policyVersion: 'v1'
  } as never
}

function validOutput() {
  return {
    conclusion: {
      direction: 'bullish' as const,
      summary: 'BTC 持仓增加、价格走高，资金费率小幅为正。',
      change: 'BTC 持仓 24 小时增加，价格同向。',
      causalChain: '杠杆回补 → 新增仓位承接 → 价格走高。',
      conditions: ['后续持仓与价格保持同向。'],
      macro: '本次宏观面板未给出新的冲击读数。',
      evidenceStrength: '支持证据来自最新持仓、费率与价格读数。',
      dataGaps: []
    },
    knownFacts: [{ factId: 'mi-fact-oi', statement: 'BTC 持仓 24 小时上升。', evidenceRefIds: ['mi-ev-oi'] }],
    transmissionHypotheses: [{ statement: '该反应可能与杠杆回补相关。', evidenceRefIds: ['mi-ev-oi'] }],
    marketReaction: [{ statement: 'BTC 价格出现短期变化。', factIds: ['mi-fact-price'], evidenceRefIds: ['mi-ev-price'] }],
    supportingEvidence: [{ statement: '持仓读数可见。', evidenceRefId: 'mi-ev-oi' }],
    counterEvidence: [{ statement: '当前证据不足以确认因果关系。', evidenceRefId: 'mi-ev-price' }],
    scenarios: [{
      asset: 'BTC',
      horizon: '0-15m',
      baseCase: '维持条件式观察。',
      conditions: ['后续持仓数据保持可比。'],
      invalidation: { kind: 'fact', factId: 'mi-fact-oi', relation: 'below', statement: '持仓转为下降且价格走低。' },
      status: 'pending'
    }],
    directions: [
      { horizon: 'short', direction: 'bullish', rationale: '短期持仓与价格同向。', confidence: 'medium', evidenceRefIds: ['mi-ev-oi'] },
      { horizon: 'medium', direction: 'range', rationale: '中期缺少资金面变化。', confidence: 'low', evidenceRefIds: ['mi-ev-oi'] },
      { horizon: 'long', direction: 'range', rationale: '长期证据不足，按区间对待。', confidence: 'low', evidenceRefIds: ['mi-ev-oi'] }
    ],
    nextCatalysts: [{ statement: '关注下一次资金费率结算。', evidenceRefIds: ['mi-ev-funding'] }],
    dataCaveats: ['持仓只代表 Binance USDT-M 永续单一交易所。'],
    evidenceRefs: ['mi-ev-oi', 'mi-ev-funding', 'mi-ev-price']
  }
}

function validate(output: unknown, settleContent?: boolean): ReturnType<typeof validatePositioningOutput> {
  return validatePositioningOutput({
    ...contextOf(),
    snapshot: snapshot(),
    output,
    ...(settleContent === undefined ? {} : { settleContent })
  } as AnalysisValidateContext)
}

describe('derivatives base 钩子：validateOutput', () => {
  it('接受符合形状、引用与数字出处的输出', async () => {
    await expect(validate(validOutput())).resolves.toMatchObject({ ok: true })
  })

  it('缺顶层字段按平台形状拒', async () => {
    const { conclusion: _dropped, ...malformed } = validOutput()
    await expect(validate(malformed)).resolves.toMatchObject({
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

  it('settleContent 透传：第二次校验把内容规则记进 contentNotes 并照常返回 ok', async () => {
    const output = validOutput()
    output.directions[0]!.rationale = '短期资金费率 12.34% 仍在高位，方向偏空。'
    const settled = await validate(output, true)
    expect(settled).toMatchObject({ ok: true })
    expect((settled as { contentNotes?: readonly unknown[] }).contentNotes?.length ?? 0).toBeGreaterThan(0)
  })
})
