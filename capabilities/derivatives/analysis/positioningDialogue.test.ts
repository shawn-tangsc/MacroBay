import { describe, expect, it, vi } from 'vitest'

import { ANALYSIS_DIRECTION_TERMS } from '@capabilities/briefing/browser'
import { runSessionDialogueForProfile, type SessionDialogueEngineFact } from '@platform/ai/analysis-run/run/sessionDialogueEngine'

import { derivativesAnalysisVocabulary } from './analysisVocabulary'
import { positioningNarrativeSectionLabels, positioningProfile } from './positioningProfile'

/**
 * 戌狗四问的配置与对话守卫（2026-12-24 新输出口径）。
 *
 * 四块：建议 → 依据（仓位状态）→ 要盯的三件事 → 什么情况下改口；
 * 没有方向问（chip）、没有「建议 / 避免」两行动作问、没有环境三件套。
 */

const fact = (metric: string, value: number | string, unit: string | null, subject = 'BTC'): SessionDialogueEngineFact => ({
  metric, value, unit, subject, observedAt: '2026-12-07T04:40:00.000Z', asOf: '2026-12-07T04:43:00.000Z',
  sourceLabel: '来源', factId: `f-${metric}-${subject}`, evidenceRefId: `e-${metric}-${subject}`
})

const positioningFacts: readonly SessionDialogueEngineFact[] = [
  fact('open-interest-notional-usd', 5_254_000_000, 'USD', 'BTC'),
  fact('open-interest-change-24h-pct', 1.66, 'percent', 'BTC'),
  fact('open-interest-notional-usd', 3_927_000_000, 'USD', 'ETH'),
  fact('open-interest-change-24h-pct', 5.33, 'percent', 'ETH'),
  fact('funding-rate-percent', 0.007514, 'percent', 'BTC'),
  fact('funding-rate-percent', -0.000422, 'percent', 'ETH'),
  fact('price-return-24h', 3.7, 'percent', 'BTC'),
  fact('price-return-24h', -0.28, 'percent', 'QQQUSDT'),
  fact('long-short-ratio-top-position', 1.6476, null, 'BTC'),
  fact('long-short-ratio-top-account', 2.1368, null, 'BTC'),
  fact('long-short-ratio-all-account', 1.9621, null, 'BTC'),
  fact('footprint-densest-low-usd', 44400, 'USD', 'BTC'),
  fact('footprint-densest-high-usd', 44700, 'USD', 'BTC'),
  fact('footprint-densest-share-percent', 12.5, 'percent', 'BTC'),
  fact('footprint-densest-distance-pct', 2.5, 'percent', 'BTC'),
  // 环境三件套已不在白名单里；放一条进去证明它不会被带进任一段。
  fact('fear-greed-band', 'neutral', null, 'fear-greed-index')
]

const metricsOf = (id: string): readonly string[] =>
  positioningProfile.questions.find(question => question.id === id)?.metrics ?? []
const subjectsOf = (id: string): readonly string[] | undefined =>
  positioningProfile.questions.find(question => question.id === id)?.subjects

const answers = [
  'BTC 新多：别追多；有多单的降杠杆；空仓等 OI 转减。ETH 新多，同法。',
  'BTC 新多：持仓 52.54 亿美元、24 小时 +1.66%，价格 24 小时 +3.7%；费率 0.007514% 偏松；大户持仓比 1.6476。ETH 同向。',
  '下一次结算时间这次没给到（具名缺口）；盯持仓 24 小时 +1.66% 与价格 24 小时 +3.7% 是否同向；强平带距离这次没给到（具名缺口）。',
  '持仓或价格任一转向：由加仓转去杠杆，或价格由涨转跌，就改口。'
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
  it('第一问带杠杆面读数，价格只要 24 小时，标的只限 BTC/ETH', () => {
    const metrics = metricsOf('previous')
    for (const metric of ['open-interest-notional-usd', 'open-interest-change-24h-pct', 'price-return-24h', 'funding-rate-percent']) {
      expect(metrics).toContain(metric)
    }
    expect(metrics).not.toContain('price-return-2h')
    expect(subjectsOf('previous')).toEqual(['BTC', 'ETH'])
  })

  it('第二问是依据：带持仓、价格、费率与三条多空比，不带旧组合态', () => {
    const metrics = metricsOf('judgement')
    expect(metrics).toContain('funding-rate-percent')
    expect(metrics).toContain('price-return-24h')
    expect(metrics).toContain('long-short-ratio-top-position')
    expect(metrics).not.toContain('positioning-state')
  })

  it('环境三件套不在任何一个问的白名单里，也没有 transmission 这一问', () => {
    const all = positioningProfile.questions.flatMap(question => question.metrics)
    for (const metric of ['change-1d-usd', 'etf-net-flow-usd', 'event-name', 'scheduled-at', 'fear-greed-band']) {
      expect(all).not.toContain(metric)
    }
    expect(positioningProfile.questions.some(question => question.id === 'transmission')).toBe(false)
  })

  it('四段映射：每块只取自己那一问', () => {
    const sections = positioningProfile.narrative.sections
    for (const key of ['previous', 'judgement', 'expectation', 'plan'] as const) {
      expect(sections.find(section => section.key === key)?.from).toEqual([key])
    }
  })

  it('照问法作答不会被判「查无出处」，整条不失败，且没有方向 / 两行动作', async () => {
    const { result } = await runPositioning()
    expect(result.kind).toBe('ok')
    if (result.kind !== 'ok') return
    expect(String(result.narrative.previous)).toContain('别追多')
    expect(String(result.narrative.judgement)).toContain('新多')
    expect(result.narrative.direction).toBeUndefined()
    expect(result.narrative.confidence).toBeUndefined()
    expect(result.sessionPlan).toBeUndefined()
  })

  it('时间轴那一行的四段用戌狗自己那套标题', async () => {
    const { result } = await runPositioning()
    expect(result.kind).toBe('ok')
    if (result.kind !== 'ok') return
    const labels = positioningNarrativeSectionLabels['zh-CN']
    expect(labels).toEqual({ previous: '建议', judgement: '依据', expectation: '要盯的三件事', plan: '什么情况下改口' })
    expect(String(result.narrative.judgement)).toContain('0.007514%')
    expect(String(result.narrative.expectation)).toContain('具名缺口')
  })

  it('读数里没有代币化纳指', async () => {
    const { prompts } = await runPositioning()
    const first = prompts[0] ?? ''
    const readings = first.split('\n').filter(line => line.includes('价格收益'))
    expect(readings.length).toBeGreaterThan(0)
    expect(readings.some(line => line.startsWith('BTC'))).toBe(true)
    expect(first).not.toContain('QQQUSDT')
  })
})

describe('戌狗：新口径写进问法里', () => {
  const questionOf = (id: string) => positioningProfile.questions.find(question => question.id === id)

  it('第一问：建议优先、动作句、不写方向词', () => {
    const question = questionOf('previous')
    expect(question?.zh).toContain('第一句就是动作句')
    expect(question?.zh).toContain('不写行情方向词')
    expect(question?.en).toContain('no market-direction words')
  })

  it('第一问：照抄给到的位数，三条多空比不许平均成一个数', () => {
    const question = questionOf('previous')
    expect(question?.zh).toContain('不凑整、不补 0')
    expect(question?.zh).toContain('三条多空比不许平均成一个数')
    expect(question?.en).toContain('never average the three into one number')
  })

  it('两个资产不同象限就分开，不许取平均', () => {
    const question = questionOf('previous')
    expect(question?.zh).toContain('不许取平均')
    expect(question?.zh).toContain('两者整体')
    expect(question?.en).toContain('never average them')
  })

  it('第二问：仓位状态五档与费率必须带符号', () => {
    const question = questionOf('judgement')
    for (const state of ['新多', '空头回补', '新空', '多头被清', '判不出']) expect(question?.zh).toContain(state)
    expect(question?.zh).toContain('0.000178% 不许写成 0%')
  })

  it('第三问要带数、距离、时间；第四问是可核对条件且是散文', () => {
    expect(questionOf('expectation')?.zh).toContain('带数、距离、时间')
    expect(questionOf('plan')?.zh).toContain('可核对的条件')
    expect(questionOf('plan')?.shape).toBe('prose')
  })
})
