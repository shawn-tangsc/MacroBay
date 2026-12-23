import { describe, expect, it, vi } from 'vitest'

import { ANALYSIS_DIRECTION_TERMS } from '@capabilities/briefing/browser'
import { runSessionDialogueForProfile, type SessionDialogueEngineFact } from '@platform/ai/analysis-run/run/sessionDialogueEngine'

import { derivativesAnalysisVocabulary } from './analysisVocabulary'
import { positioningNarrativeSectionLabels, positioningProfile } from './positioningProfile'

/**
 * 戌狗六问的配置与对话守卫（B4-4 从产品 `analysisSessionProfilesPositioning.test.ts` 迁回）。
 *
 * 能力包只经平台 `runSessionDialogueForProfile` 跑 positioningProfile，不再 import 产品
 * 对话适配器（`analysisSessionDialogueExecution` / `analysisSessionDialogueRecord` /
 * `analysisSessionDialoguePrototype`）：题面/白名单/四段映射归本包，对话引擎归平台。
 */

const fact = (metric: string, value: number | string, unit: string | null, subject = 'BTC'): SessionDialogueEngineFact => ({
  metric, value, unit, subject, observedAt: '2026-12-07T04:40:00.000Z', asOf: '2026-12-07T04:43:00.000Z',
  sourceLabel: '来源', factId: `f-${metric}-${subject}`, evidenceRefId: `e-${metric}-${subject}`
})

/** 那次失败运行的读数形状，加上环境三块与一条代币化纳指（用来证明价格只取币）。 */
const positioningFacts: readonly SessionDialogueEngineFact[] = [
  fact('open-interest-notional-usd', 5_254_000_000, 'USD', 'BTC'),
  fact('open-interest-change-24h-pct', 1.66, 'percent', 'BTC'),
  fact('open-interest-notional-usd', 3_927_000_000, 'USD', 'ETH'),
  fact('open-interest-change-24h-pct', 5.33, 'percent', 'ETH'),
  fact('funding-rate-percent', 0.007514, 'percent', 'BTC'),
  fact('funding-rate-percent', -0.000422, 'percent', 'ETH'),
  fact('positioning-state', 'refilling', null, 'BTC'),
  fact('price-return-24h', 3.7, 'percent', 'BTC'),
  fact('price-return-2h', 0.4, 'percent', 'BTC'),
  fact('price-return-24h', -0.28, 'percent', 'QQQUSDT'),
  fact('change-1d-usd', -120_000_000, 'USD', 'stablecoins'),
  fact('etf-net-flow-usd', 84_000_000, 'USD', 'BTC'),
  fact('event-name', '零售销售(年率)', null, 'economic-indicator'),
  fact('scheduled-at', '2026-12-07T05:00:00.000Z', 'UTC', 'economic-indicator'),
  fact('fear-greed-band', 'neutral', null, 'fear-greed-index')
]

const metricsOf = (id: string): readonly string[] =>
  positioningProfile.questions.find(question => question.id === id)?.metrics ?? []
const subjectsOf = (id: string): readonly string[] | undefined =>
  positioningProfile.questions.find(question => question.id === id)?.subjects

const answers = [
  'BTC 持仓 52.54 亿美元、24 小时 +1.66%，价格 24 小时 +3.7%，价涨仓增＝新多进场；ETH 持仓 +5.33%，同向。',
  'BTC 费率 0.007514%、ETH −0.000422%：正费率多头付空头，负费率空头付多头；相对中性水平偏松，不接近拥挤。',
  '资金面：稳定币净流出、BTC 现货 ETF 净流入；宏观：最近一场是零售销售，05:00 公布；情绪不在极值档。',
  '接下来看持仓是否继续缩、下一次结算费率是否延续这个符号；不再同向就是这次判断失效。',
  '局面：杠杆在加、费率不紧。\n建议：分批减仓，等确认。\n避免：不追第一根放量。',
  '方向：震荡｜置信度：中'
]

async function runPositioning() {
  let index = 0
  const prompts: string[] = []
  const result = await runSessionDialogueForProfile({
    runId: 'mi-ar-positioning',
    asOf: '2026-12-07T04:43:00.000Z',
    profile: positioningProfile,
    facts: positioningFacts,
    evidenceRefs: [],
    language: 'zh-CN',
    directionTerms: ANALYSIS_DIRECTION_TERMS,
    metricName: metric => (metric === 'price-return-24h'
      ? '价格收益'
      : (derivativesAnalysisVocabulary.metric as Readonly<Record<string, string>>)[metric] ?? metric),
    signal: undefined,
    now: () => '2026-12-07T04:43:00.000Z',
    timeoutMs: 30_000,
    invokeText: vi.fn(async ({ messages }: { messages: readonly { content: string }[] }) => {
      prompts.push(messages.map(message => message.content).join('\n'))
      return { ok: true as const, text: answers[index++] ?? '' }
    })
  })
  return { result, prompts }
}

describe('戌狗：问法要引用的读数必须在白名单里', () => {
  it('第一问带持仓与价格两条腿，价格只要 24 小时', () => {
    const metrics = metricsOf('previous')
    for (const metric of ['open-interest-notional-usd', 'open-interest-change-24h-pct', 'price-return-24h']) {
      expect(metrics).toContain(metric)
    }
    expect(metrics).not.toContain('price-return-2h')
    expect(subjectsOf('previous')).toEqual(['BTC', 'ETH'])
  })

  it('第二问只讲费率：白名单就是费率与组合态', () => {
    const metrics = metricsOf('judgement')
    expect(metrics).toContain('funding-rate-percent')
    expect(metrics).toContain('positioning-state')
    expect(metrics).toContain('price-return-24h')
    expect(metrics).not.toContain('open-interest-change-24h-pct')
  })

  it('第三问的环境三块都在白名单里', () => {
    const metrics = metricsOf('transmission')
    for (const metric of ['change-1d-usd', 'etf-net-flow-usd', 'event-name', 'scheduled-at', 'fear-greed-band']) {
      expect(metrics).toContain(metric)
    }
  })

  it('四段映射：费率段只含费率，环境与「盯什么」合成一段', () => {
    const sections = positioningProfile.narrative.sections
    expect(sections.find(section => section.key === 'judgement')?.from).toEqual(['judgement'])
    expect(sections.find(section => section.key === 'expectation')?.from).toEqual(['transmission', 'expectation'])
  })

  it('照问法作答不会被判「查无出处」，整条不失败', async () => {
    const { result } = await runPositioning()
    expect(result.kind).toBe('ok')
    if (result.kind !== 'ok') return
    expect(String(result.narrative.previous)).toContain('价涨仓增')
    expect(String(result.narrative.judgement)).not.toContain('持仓')
  })

  it('时间轴那一行的四段用戌狗自己那套标题', async () => {
    const { result } = await runPositioning()
    expect(result.kind).toBe('ok')
    if (result.kind !== 'ok') return
    const labels = positioningNarrativeSectionLabels['zh-CN']
    const body = [
      `${labels.previous}\n${result.narrative.previous}`,
      `${labels.judgement}\n${result.narrative.judgement}`,
      `${labels.expectation}\n${result.narrative.expectation}`,
      `${labels.plan}\n建议：${result.sessionPlan?.suggested}\n避免：${result.sessionPlan?.avoid}`
    ].join('\n\n')
    expect(body).toContain('持仓与价格')
    expect(body).toContain('费率与拥挤')
    expect(body).not.toContain('过去 8 小时')
  })

  it('第一问的读数里没有代币化纳指', async () => {
    const { prompts } = await runPositioning()
    const first = prompts[0] ?? ''
    const readings = first.split('\n').filter(line => line.includes('价格收益'))
    expect(readings.length).toBeGreaterThan(0)
    expect(readings.some(line => line.startsWith('BTC'))).toBe(true)
    expect(first).not.toContain('QQQUSDT')
  })
})

describe('戌狗：精度与不取平均的要求写在问法里', () => {
  const questionOf = (id: string) => positioningProfile.questions.find(question => question.id === id)

  it('第一问要求照抄给到的位数，三条多空比不许平均成一个数', () => {
    const question = questionOf('previous')
    expect(question?.zh).toContain('每个数按给到的原样精度写')
    expect(question?.zh).toContain('不凑整、不补 0、不把三条平均成一个数')
    expect(question?.en).toContain('no rounding, no padding zeros, never averaged into one number')
  })

  it('第一问：两个资产不同象限就分两段，不许取平均', () => {
    const question = questionOf('previous')
    expect(question?.zh).toContain('不许取平均')
    expect(question?.zh).toContain('「两者整体」')
    expect(question?.en).toContain('never averaged, never folded into one "overall" sentence')
  })

  it('第二问：费率必须带符号，0.000178% 不许写成 0%', () => {
    const question = questionOf('judgement')
    expect(question?.zh).toContain('费率值必须带符号、按给到的原样精度写')
    expect(question?.zh).toContain('0.000178% 不许写成 0% 或 0.00%')
    expect(question?.en).toContain('0.000178% must never become 0% or 0.00%')
  })
})
