import { describe, expect, it } from 'vitest'

import type { AnalysisRunContext, AnalysisValidateContext } from '@platform/ai/analysis-run/contracts/hooks'
import { buildAnalysisReferenceMap } from '@platform/ai/analysis-run/prompt/referenceHandles'

import { intelligenceAnalysisHookContributions } from './hooks'
import { newsPromptSlicePolicy } from './newsPromptSlice'
import {
  buildNewsSentimentPrompt,
  matchNewsSentimentTrigger,
  validateNewsSentimentOutput
} from './newsSentimentBase'
import { NEWS_ANALYSIS_PROMPT_VERSION, NEWS_ANALYSIS_SKILL_VERSION } from './newsAnalysisLine'

const asOf = '2026-11-17T12:00:00.000Z'
const timeZone = 'Asia/Shanghai'

const fact = (input: Readonly<Record<string, unknown>>) => ({
  domain: 'capital', subject: 'BTC', unit: 'percent', sourceId: 'source', sourceLabel: 'source',
  asOf, freshness: 'fresh', confidence: 1, comparability: 'comparable', ...input
})

const facts = [
  fact({
    factId: 'triggered-news:item-1', evidenceRefId: 'news:item-1', domain: 'sentiment', metric: 'news-sentiment',
    value: 'bearish · strength 3/5｜Bitcoin ETF flows turn negative｜Excerpt', subjectLabel: 'Bitcoin ETF flows turn negative',
    observedAt: '2026-11-17T11:59:00.000Z', publishedAt: '2026-11-17T11:59:00.000Z', sourceId: 'coindesk-rss', sourceLabel: 'coindesk-rss'
  }),
  fact({
    factId: 'fact-A', evidenceRefId: 'ev-A', metric: 'etf-net-flow-usd', value: '-2.92%', observedAt: '2026-11-17T11:30:00.000Z'
  }),
  fact({
    factId: 'fact-B', evidenceRefId: 'ev-B', domain: 'funding', metric: 'funding-rate', value: '0.01%',
    observedAt: '2026-11-17T11:40:00.000Z'
  })
]
const snapshot = {
  facts,
  evidenceRefs: [{ evidenceRefId: 'news:item-1' }, { evidenceRefId: 'ev-A' }, { evidenceRefId: 'ev-B' }],
  trigger: { source: 'intelligence-item', itemId: 'item-1', factId: 'triggered-news:item-1', evidenceRefId: 'news:item-1' }
}
const handles = buildAnalysisReferenceMap(snapshot as never)
const f = (factId: string): string => handles.factHandleById.get(factId)!
const e = (evidenceRefId: string): string => handles.evidenceHandleById.get(evidenceRefId)!

const body = (): Record<string, unknown> => ({
  what: {
    evidenceRef: e('news:item-1'), actor: '据报道，', action: '某公司宣布裁员。',
    whyRelated: '这会压低风险偏好，对 BTC 偏空。', stance: 'bearish'
  },
  reading: {
    checks: [
      { evidenceRef: e('ev-A'), effect: 'supports', statement: 'ETF 净流出 -2.92%。' },
      { evidenceRef: e('ev-B'), effect: 'supports', statement: '资金费率 0.01%。' }
    ],
    contradiction: false,
    verdict: 'supports'
  },
  outlook: {
    direction: 'bearish',
    mechanism: '短期偏空。',
    watchFor: [{ refKind: 'fact', ref: f('fact-A') }],
    invalidation: { refKind: 'fact', factRef: f('fact-B') }
  },
  gaps: []
})

const runContext = (overrides: Readonly<Record<string, unknown>> = {}): AnalysisRunContext => ({
  run: {
    id: 'run-1', analysisKind: 'news', moduleId: 'news-sentiment', triggerKey: 'news.manual',
    ...overrides
  } as never,
  now: asOf,
  timeZone,
  getLanguage: async () => 'zh-CN'
})

describe('intelligence base：触发认领', () => {
  it('认新闻身份的手动键与 news.* 键，不抢信号键的市场身份', () => {
    expect(matchNewsSentimentTrigger({ triggerKey: 'news.manual' })).toMatchObject({
      capabilityId: 'intelligence',
      analysisKind: 'news',
      analysisId: 'news-sentiment',
      profileId: 'news-sentiment'
    })
    expect(matchNewsSentimentTrigger({ triggerKey: 'news.manual', moduleId: 'news-sentiment' })).toMatchObject({
      analysisKind: 'news', moduleId: 'news-sentiment'
    })
    expect(matchNewsSentimentTrigger({ triggerKey: 'news.retry' })).toMatchObject({ analysisKind: 'news' })
    expect(matchNewsSentimentTrigger({ triggerKey: 'news.manual', analysisKind: 'news' })).toMatchObject({ analysisKind: 'news' })

    // 信号键的 canonical 身份是 intelligence/market/news-sentiment，不归新闻身份。
    expect(matchNewsSentimentTrigger({ triggerKey: 'signal.news-sentiment.strong-story', moduleId: 'news-sentiment' })).toBeUndefined()
    expect(matchNewsSentimentTrigger({ triggerKey: 'signal.capital.stablecoin-flow', moduleId: 'capital' })).toBeUndefined()
    expect(matchNewsSentimentTrigger({ triggerKey: 'manual.refresh' })).toBeUndefined()
  })
})

describe('intelligence base：提示词材料', () => {
  it('给出新闻档 profile/版本/领域规则/切片/领域契约扩展，不依赖产品 prompt 模块', async () => {
    const spec = await buildNewsSentimentPrompt(runContext())
    expect(spec.profileId).toBe('news-sentiment')
    expect(spec.promptVersion).toBe(NEWS_ANALYSIS_PROMPT_VERSION)
    expect(spec.skillVersion).toBe(NEWS_ANALYSIS_SKILL_VERSION)
    expect(spec.outputSchemaVersion).toBe(1)
    // outputContract 只交领域扩展：不再是整份 schema JSON（完整字段示例在 sections.output）。
    expect(spec.outputContract).toContain('新闻解读输出领域扩展')
    expect(spec.outputContract).not.toContain('"evidenceRef"')
    expect(spec.outputContract).not.toContain('"reading"')
    expect(spec.systemRules?.length ?? 0).toBeGreaterThan(0)
    expect(spec.systemRules?.some(rule => rule.includes('引用规则'))).toBe(true)
    expect(spec.readableNames?.metric?.['news-sentiment']?.['zh-CN']).toBeTruthy()

    const sections = Object.fromEntries((spec.sections ?? []).map(section => [section.id, section.text]))
    expect(Object.keys(sections)).toEqual(expect.arrayContaining(['guide', 'profile', 'output', 'slices']))
    expect(sections.guide).toContain('重点舆情')
    expect(sections.guide).toContain('必答三问')
    expect(sections.profile).toContain('news-sentiment')
    expect(sections.output).toContain('"what"')
    expect(sections.output).toContain('"reading"')
    expect(sections.slices).toContain(String(newsPromptSlicePolicy.maximumMarketFacts))
  })

})

describe('intelligence base：输出领域校验', () => {
  const validateContext = (output: unknown): AnalysisValidateContext => ({
    ...runContext(),
    snapshot: snapshot as never,
    output
  })

  it('合法新闻四块输出按能力校验通过，不按句式拒正文', async () => {
    const verdict = await validateNewsSentimentOutput(validateContext(body()))
    expect(verdict.ok).toBe(true)
    if (!verdict.ok) return
    expect((verdict.output as { what: { stance: string } }).what.stance).toBe('bearish')
  })

  it('形状缺失按 invalid-output-schema 拒绝，保留 rule', async () => {
    const verdict = await validateNewsSentimentOutput(validateContext({ what: {} }))
    expect(verdict.ok).toBe(false)
    if (verdict.ok) return
    expect(verdict.errorCode).toBe('analysis-invalid-output-schema')
    expect(verdict.rule).toBe('news-shape:top-level')
  })

  it('settleContent 透传：首轮不带 contentNotes，第二次校验把 unchecked 作为 contentNotes 带出', async () => {
    const withMismatch = body()
    ;(withMismatch.what as Record<string, unknown>).action = ''
    const first = await validateNewsSentimentOutput({ ...validateContext(withMismatch), settleContent: false })
    expect(first.ok).toBe(true)
    if (!first.ok) return
    expect(first.contentNotes).toBeUndefined()

    const settled = await validateNewsSentimentOutput({ ...validateContext(withMismatch), settleContent: true })
    expect(settled.ok).toBe(true)
    if (!settled.ok) return
    expect(settled.contentNotes).toEqual(expect.arrayContaining([
      expect.objectContaining({ rule: 'news-what-missing' })
    ]))
  })

  it('hooks 贡献的 base 四个方法齐（§4.1.14 C）', async () => {
    const base = intelligenceAnalysisHookContributions[0]?.base
    expect(base).toMatchObject({})
    expect(typeof base?.matchTrigger).toBe('function')
    expect(typeof base?.buildPrompt).toBe('function')
    expect(typeof base?.validateOutput).toBe('function')
    expect(typeof base?.buildSnapshot).toBe('function')
    // 校验走能力实现：同一个非法输出在两个入口得出同一条规则。
    await expect(base?.validateOutput?.({ ...runContext(), snapshot: snapshot as never, output: { what: {} } }))
      .resolves.toMatchObject({ ok: false, rule: 'news-shape:top-level' })
  })

})
