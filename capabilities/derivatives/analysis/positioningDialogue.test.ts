import { describe, expect, it, vi } from 'vitest'

import { ANALYSIS_DIRECTION_TERMS } from '@capabilities/briefing/browser'
import { runSessionDialogueForProfile, type SessionDialogueEngineFact } from '@platform/ai/analysis-run/run/sessionDialogueEngine'

import { derivativesAnalysisVocabulary } from './analysisVocabulary'
import { positioningNarrativeSectionLabels, positioningProfile } from './positioningProfile'

/**
 * 戌狗三问的配置与对话守卫（2026-12-25 行业标准：后台三问，只展示 report 一段话）。
 *
 * reasoning / invalidation 是内部判断、不展示；report 是唯一展示段（页面与推送正文），
 * 没有四段小标题、没有方向问、没有「建议 / 避免」两行动作问、没有环境三件套。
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
  fact('liquidation-band-below-distance-pct', 2.1, 'percent', 'BTC'),
  fact('funding-next-settlement-at', '2026-12-07T08:00:00.000Z', 'UTC', 'BTC'),
  // 环境三件套已不在白名单里；放一条进去证明它不会被带进任一段。
  fact('fear-greed-band', 'neutral', null, 'fear-greed-index')
]

const metricsOf = (id: string): readonly string[] =>
  positioningProfile.questions.find(question => question.id === id)?.metrics ?? []
const subjectsOf = (id: string): readonly string[] | undefined =>
  positioningProfile.questions.find(question => question.id === id)?.subjects

const answers = [
  'BTC 新多：持仓 52.54 亿美元、24 小时 +1.66%，价格 24 小时 +3.7%，费率 0.007514%（偏松）；大户持仓比 1.6476。ETH 同向。',
  '最近的风险是下方强平带距现价 2.1%；持仓或价格任一转向就说明判断错了。',
  'BTC、ETH 都是新多，费率 0.007514%——别追多；等持仓转减再看。'
]

async function runPositioning(answersOverride?: readonly string[]) {
  let index = 0
  const script = answersOverride ?? answers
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
      return { ok: true as const, text: script[index++] ?? '' }
    })
  })
  return { result, prompts }
}

describe('戌狗：三问的读数白名单', () => {
  it('第一问带判断仓位与费率用得上的杠杆面读数，标的只限 BTC/ETH', () => {
    const metrics = metricsOf('reasoning')
    for (const metric of ['open-interest-notional-usd', 'open-interest-change-24h-pct', 'price-return-24h', 'funding-rate-percent']) {
      expect(metrics).toContain(metric)
    }
    expect(metrics).not.toContain('price-return-2h')
    expect(subjectsOf('reasoning')).toEqual(['BTC', 'ETH'])
  })

  it('第二问是风险与反证：带结算前预估、下次结算与强平带估算', () => {
    const metrics = metricsOf('invalidation')
    for (const metric of [
      'funding-estimated-rate-percent', 'funding-next-settlement-at', 'funding-basis-rate-percent',
      'liquidation-band-below-distance-pct', 'liquidation-band-below-notional-usd',
      'liquidation-map-total-notional-usd'
    ]) expect(metrics).toContain(metric)
    expect(subjectsOf('invalidation')).toEqual(['BTC', 'ETH'])
  })

  it('第三问不带新读数（复用前两问）', () => {
    expect(metricsOf('report')).toEqual([])
  })

  it('环境三件套不在任何一个问的白名单里，也没有 transmission / 四问旧档', () => {
    const all = positioningProfile.questions.flatMap(question => question.metrics)
    for (const metric of ['change-1d-usd', 'etf-net-flow-usd', 'event-name', 'scheduled-at', 'fear-greed-band']) {
      expect(all).not.toContain(metric)
    }
    expect(positioningProfile.questions.some(question => question.id === 'transmission')).toBe(false)
    expect(positioningProfile.questions.some(question => question.id === 'previous')).toBe(false)
  })

  it('单段映射：只展示 report 这一段', () => {
    expect(positioningProfile.narrative.sections).toEqual([{ key: 'report', from: ['report'] }])
    expect(positioningProfile.summaryFrom).toBe('report')
  })

  it('照三问作答整条不失败，只产出 report 这一段，没有方向 / 两行动作 / 旧四段', async () => {
    const { result } = await runPositioning()
    expect(result.kind).toBe('ok')
    if (result.kind !== 'ok') return
    expect(String(result.narrative.report)).toContain('别追多')
    expect(result.narrative.previous).toBeUndefined()
    expect(result.narrative.judgement).toBeUndefined()
    expect(result.narrative.expectation).toBeUndefined()
    expect(result.narrative.plan).toBeUndefined()
    expect(result.narrative.direction).toBeUndefined()
    expect(result.narrative.confidence).toBeUndefined()
    expect(result.sessionPlan).toBeUndefined()
  })

  it('单段标签只有 report，且与平台对拍', async () => {
    expect(positioningNarrativeSectionLabels).toEqual({
      'zh-CN': { report: '正文' },
      'en-US': { report: 'Report' }
    })
    const { result } = await runPositioning()
    expect(result.kind).toBe('ok')
    if (result.kind !== 'ok') return
    expect(String(result.narrative.report)).toContain('0.007514%')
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

describe('戌狗：单段正文的两种场景', () => {
  it('拥挤场景：report 是一段带结论、动作与改口的自然语言，不拆四段', async () => {
    const report = 'BTC、ETH 都是新多，费率 0.007514% 已偏高——这波涨是杠杆撑起来的，追多的性价比很差。有单的降杠杆、止损放已发生的密集带下方；空仓先别追，等持仓转减或费率回中性。跌破密集带且 24 小时持仓转减，这波新多就散了，到时再重看。'
    const { result } = await runPositioning([
      'BTC、ETH 都是新多；费率 0.007514%；真正有信息量的是持仓增、价格涨、费率偏高＝杠杆撑起来的涨。',
      '最近的风险是下方密集带与强平带距现价 2.1%；跌破密集带且 24 小时持仓转减就说明判断错了。',
      report
    ])
    expect(result.kind).toBe('ok')
    if (result.kind !== 'ok') return
    expect(result.narrative.report).toBe(report)
    expect(result.narrative.report).toContain('降杠杆')
    expect(result.narrative.report).toContain('再重看')
    expect(Object.keys(result.narrative).filter(key => key !== 'direction' && key !== 'confidence')).toEqual(['report'])
  })

  it('平静场景：一句话就够，不硬凑段数或条数', async () => {
    const report = '这个命中只到记录级别，现在还不用动手。'
    const { result } = await runPositioning([
      'BTC、ETH 都在新多，但费率 0.007514% 与持仓 1.66% 都还正常，这次快照没有特别有信息量的事实。',
      '最近没有临近的强平带或结算风险；持仓或价格转向再重看。',
      report
    ])
    expect(result.kind).toBe('ok')
    if (result.kind !== 'ok') return
    expect(result.narrative.report).toBe(report)
    expect(String(result.narrative.report).length).toBeLessThan(40)
    expect(result.narrative.report).not.toContain('建议')
    expect(result.narrative.report).not.toContain('依据')
  })
})

describe('戌狗：三问口径写进题面', () => {
  const questionOf = (id: string) => positioningProfile.questions.find(question => question.id === id)

  it('第一问：内部判断，不铺全表、不进出口', () => {
    const question = questionOf('reasoning')
    expect(question?.zh).toContain('内部，不展示')
    expect(question?.zh).toContain('不铺全表')
    expect(question?.zh).toContain('这一问不进给客户的正文')
    expect(question?.en).toContain('never reaches the client')
  })

  it('第二问：最近的风险在哪 + 什么情况说明判断错了', () => {
    const question = questionOf('invalidation')
    expect(question?.zh).toContain('最近的风险在哪')
    expect(question?.zh).toContain('什么情况说明判断错了')
    expect(question?.en).toContain('where is the nearest risk')
  })

  it('第三问：一段自然的话，第一句给判断和动作，风平浪静一句话', () => {
    const question = questionOf('report')
    expect(question?.zh).toContain('第一句给判断和该做什么')
    expect(question?.zh).toContain('风平浪静时一句话就够')
    expect(question?.zh).toContain('不凑段、不凑条、不设小标题')
    expect(question?.zh).toContain('只引 2–3 个真正支撑结论的读数')
    expect(question?.zh).toContain('不写行情方向词')
    expect(question?.zh).toContain('不写目标价、胜率')
    expect(question?.zh).toContain('200–300 字')
    expect(question?.en).toContain('one natural-language flash note')
    expect(question?.en).toContain('one sentence is enough')
  })

  it('可选观点卡问：排在最后、非 fatal、不带新读数，题面写清六条高门槛与不送清单', () => {
    const question = questionOf('postCard')
    expect(question).toMatchObject({ shape: 'prose', fatal: false, metrics: [] })
    expect(question?.zh).toContain('回答一张观点卡正文＝你决定送')
    expect(question?.zh).toContain('回答「不送」或留空＝不送')
    expect(question?.zh).toContain('六条同时满足才送')
    expect(question?.zh).toContain('2–4 个带截至时刻与出处的可核读数')
    expect(question?.zh).toContain('失效条件 / 什么算看错')
    expect(question?.zh).toContain('影响面至少到 BTC/ETH 或美股/宏观级')
    expect(question?.zh).toContain('与上次比有变化 / 新催化 / 反常识')
    expect(question?.zh).toContain('读者今天可能因此动钱 / 防亏 / 改判断')
    expect(question?.zh).toContain('单币种小币 / 小众事件')
    expect(question?.zh).toContain('与上次同判断且无变化')
    expect(question?.zh).toContain('不复述整篇 report')
    expect(question?.en).toContain('Optional view-card question')
    expect(question?.en).toContain('six hold at once')
    expect(question?.en).toContain('do not repeat the whole report')
  })
})

describe('戌狗：可选观点卡问的真实对话循环', () => {
  it('回答观点卡正文：原样进 answers，观点卡问的提示里带着 report 原文', async () => {
    const card = 'BTC、ETH 都是新多，杠杆撑起来的涨；管到下一次 00:00 UTC 结算，跌破 46800 且 24 小时持仓转减就重看。'
    const { result, prompts } = await runPositioning([...answers, card])
    expect(result.kind).toBe('ok')
    if (result.kind !== 'ok') return
    expect(result.answers.postCard).toBe(card)
    expect(result.gaps).toEqual([])
    expect(prompts).toHaveLength(4)
    expect(prompts[3]).toContain(answers[2])
  })

  it('回答「不送」或留空：分析仍成功，不产生观点卡', async () => {
    const skipped = await runPositioning([...answers, '不送'])
    expect(skipped.result.kind).toBe('ok')
    if (skipped.result.kind !== 'ok') return
    expect(skipped.result.answers.postCard).toBe('不送')
    expect(skipped.result.gaps).toEqual([])

    const empty = await runPositioning(answers)
    expect(empty.result.kind).toBe('ok')
    if (empty.result.kind !== 'ok') return
    expect(Object.hasOwn(empty.result.answers, 'postCard')).toBe(false)
    expect(empty.result.gaps).toEqual([])
  })
})
