import { describe, expect, it, vi } from 'vitest'

import { runSessionOpenDialogueForRun, type SessionDialogueExecutionInput } from '../analysis-runtime/analysisSessionDialogueExecution'
import { dialogueRecordOf } from '../analysis-runtime/analysisSessionDialogueRecord'
import { composeSessionNarrative } from '../analysis-runtime/analysisSessionDialoguePrototype'
import { positioningProfile } from '../analysis-runtime/analysisSessionProfiles'

/**
 * 戌狗六问的**配置守卫**：问法点名要引用的读数，必须在该问的白名单里。
 *
 * 2026-12-07 真机 `mi-ar-0ada0efa`：第二问的问法要求「同时给出持仓与费率两个数」，白名单却只有
 * 费率与组合态；模型照着问题作答（引用了「BTC 持仓 24 小时增加 1.66%」），核出处时被判
 * `number-not-traced`，而第二问是骨架 → 整条失败。
 *
 * 这条不变式只能靠配置守：白名单是手抄的、问法是手写的，两边一漂就变成「问题要的数不许引用」。
 * 守卫按**问题 id** 断言白名单里的指标，不从问法里抽词——词表会过期，配置不会。
 *
 * 2026-12-07 用户定的四段结构：持仓×价格 / 费率与拥挤 / 环境与接下来盯什么 / 操作建议。
 * 持仓那一问必须同时带价格（单看持仓会把方向读反），费率那一问只讲费率，环境那一问带
 * 资金面、宏观与情绪三块。
 */

const fact = (metric: string, value: number | string, unit: string | null, subject = 'BTC'): SessionDialogueExecutionInput['facts'][number] => ({
  metric, value, unit, subject, observedAt: '2026-12-07T04:40:00.000Z', asOf: '2026-12-07T04:43:00.000Z',
  sourceLabel: '来源', factId: `f-${metric}-${subject}`, evidenceRefId: `e-${metric}-${subject}`
})

/** 那次失败运行的读数形状，加上环境三块与一条代币化纳指（用来证明价格只取币）。 */
const positioningFacts: readonly SessionDialogueExecutionInput['facts'][number][] = [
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
  const result = await runSessionOpenDialogueForRun({
    runId: 'mi-ar-positioning',
    asOf: '2026-12-07T04:43:00.000Z',
    facts: positioningFacts,
    evidenceRefs: [],
    language: 'zh-CN',
    profile: positioningProfile,
    signal: undefined,
    now: () => '2026-12-07T04:43:00.000Z',
    log: () => {},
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
    // 问法：「持仓名义额与 24 小时变化，配上 24 小时价格收益」——单看持仓会把方向读反。
    for (const metric of ['open-interest-notional-usd', 'open-interest-change-24h-pct', 'price-return-24h']) {
      expect(metrics).toContain(metric)
    }
    // 题面只点名 24 小时：留 2 小时会诱导拿短窗口收益解释 24 小时的持仓变化。
    expect(metrics).not.toContain('price-return-2h')
    // 同一族 metric 还有代币化纳指：这一问只许 BTC / ETH，否则读者会在持仓段读到一条指数。
    expect(subjectsOf('previous')).toEqual(['BTC', 'ETH'])
  })

  it('第二问只讲费率：白名单就是费率与组合态', () => {
    const metrics = metricsOf('judgement')
    expect(metrics).toContain('funding-rate-percent')
    expect(metrics).toContain('positioning-state')
    // 费率×价格那一支在这一问（用户 2026-12-07 定）：用同一个 24 小时窗口的价格收益。
    expect(metrics).toContain('price-return-24h')
    // 与持仓同向/背离归第一段；这里再引持仓，两段就会互相重复。
    expect(metrics).not.toContain('open-interest-change-24h-pct')
  })

  it('第三问的环境三块都在白名单里', () => {
    const metrics = metricsOf('transmission')
    // 资金面（稳定币 + ETF）、宏观（最近一场发布的名字与时刻）、情绪（档位）。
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
    // 这条是那次真机的回归：持仓 +1.66%/5.33% 与价格 +2.1% 都是本次运行记下的读数。
    const { result } = await runPositioning()
    expect(result.kind).toBe('ok')
    if (result.kind !== 'ok') return
    const record = dialogueRecordOf({ dialogue: result, profile: positioningProfile })
    expect(String(record.value.sessionNarrative.previous)).toContain('价涨仓增')
    expect(String(record.value.sessionNarrative.judgement)).not.toContain('持仓')
  })

  it('时间轴那一行的四段用戌狗自己那套标题', async () => {
    const { result } = await runPositioning()
    expect(result.kind).toBe('ok')
    if (result.kind !== 'ok') return
    const record = dialogueRecordOf({ dialogue: result, profile: positioningProfile })
    // 沿用盘口那套就会印出「过去 8 小时」——持仓看的是 24 小时变化，那是错的说法。
    const body = composeSessionNarrative({
      previous: String(record.value.sessionNarrative.previous),
      judgement: String(record.value.sessionNarrative.judgement),
      expectation: String(record.value.sessionNarrative.expectation),
      suggested: record.value.sessionPlan.suggested,
      avoid: record.value.sessionPlan.avoid,
      kind: 'positioning'
    })
    expect(body).toContain('持仓与价格')
    expect(body).toContain('费率与拥挤')
    expect(body).not.toContain('过去 8 小时')
  })

  it('第一问的读数里没有代币化纳指', async () => {
    const { prompts } = await runPositioning()
    const first = prompts[0] ?? ''
    // 读数行 2026-12-13 起是读者话（`BTC 价格收益 3.7%`），不再带 `[e…]` 句柄，所以按读数名找行。
    const readings = first.split('\n').filter(line => line.includes('价格收益'))
    expect(readings.length).toBeGreaterThan(0)
    expect(readings.some(line => line.startsWith('BTC'))).toBe(true)
    // 同一族 metric 还有代币化纳指：这一问只许 BTC / ETH，读数里不许出现 QQQUSDT。
    expect(first).not.toContain('QQQUSDT')
  })
})

/**
 * 精度要求写在**问法**里（用户 2026-12-09 拍板）。
 *
 * 读侧已经不裁小数（`analysisSessionDialogueSlices.ts` 按原始精度给），但「不许把 0.000178% 写成 0%」
 * 与「两个资产不同象限不许取平均」是模型侧的写法要求，只能写在题面里。这两段 12-09 落进
 * `analysisSessionProfiles.ts`，当晚 profile 拆成一档一个文件时丢了；这里把「问法里必须有」
 * 钉住——再拆一次文件、再抄一遍问法，丢了就红。
 */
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
