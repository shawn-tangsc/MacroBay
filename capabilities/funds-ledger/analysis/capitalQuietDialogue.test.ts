import { describe, expect, it, vi } from 'vitest'

import {
  runSessionDialogueForProfile,
  type SessionDialogueEngineFact
} from '@platform/ai/analysis-run/run/sessionDialogueEngine'

import { fundsLedgerReadableNames } from './capitalBase'
import { capitalQuietQuestions } from './capitalQuestions'
import { decideCapitalQuietDay } from './capitalQuietDay'
import {
  capitalProfile,
  capitalQuietNarrativeSectionLabels
} from './capitalProfile'
import { capitalQuietProfile } from './capitalQuietProfile'

/**
 * 资金面平静日短版走通（原产品 analysis-runtime/analysisSessionCapitalQuietDialogue 迁回本包）。
 *
 * 每天一次分析雷打不动，平静日只是写短：平静夹具 → 只问 short 档七问；非平静或读不到 7 日 →
 * 完整五问；短版四段用短版标题；正文没有自算百分比；动作段写数字/窗口词时照发。
 */
const AS_OF = '2026-12-08T00:30:00.000Z'
const TOTAL = 300_000_000_000
const DIRECTIONS = ['偏多', '偏空', '震荡', '暂不判断', '信号冲突'] as const

const fact = (metric: string, value: number): SessionDialogueEngineFact => ({
  metric, value, unit: 'USD', observedAt: AS_OF, asOf: AS_OF, subject: '稳定币', sourceLabel: '资金面',
  factId: `f-${metric}`, evidenceRefId: `e-${metric}`
})

const QUIET_FACTS: readonly SessionDialogueEngineFact[] = [
  fact('current-usd', TOTAL), fact('change-1d-usd', TOTAL * -0.0028), fact('change-7d-usd', TOTAL * -0.0093)
]
const ACTIVE_FACTS: readonly SessionDialogueEngineFact[] = [
  fact('current-usd', TOTAL),
  fact('change-1d-usd', TOTAL * -0.05),
  fact('change-7d-usd', TOTAL * -0.02),
  fact('change-30d-usd', TOTAL * -0.03),
  fact('etf-net-flow-usd', -500_000_000),
  fact('etf-net-flow-5d-usd', -1_500_000_000),
  fact('etf-net-flow-20d-usd', -3_000_000_000),
  fact('price-return-24h', -1.2),
  fact('divergence-flows-price', 1)
]

const ANSWERS: Readonly<Record<string, string>> = {
  conclusion: '稳定币总量今天几乎没动，最近一个完整 UTC 日净减 8.4 亿美元，但已连续四天净流出。',
  reasoning: '1 日净减 8.4 亿美元（数据日 12-06），7 日累计净流出 26 亿美元，30 日累计净流出 129 亿美元；连续四个交易日同向。ETF 那条腿这次没读到。',
  judgement: '只要 7 日还在流出，上行的弹药就在变少；7 日转正这条判断作废。',
  action: '先不动，等下一轮读数确认。',
  story: '钱不紧：稳定币在回流。',
  watch: '下一轮先看 ETF 净流的方向。',
  flow: '稳定币与 ETF 两条腿都在流出。',
  persistence: '是持续的。',
  divergence: '这次判出背离。',
  plan: '局面是钱在离开。\n建议：分批。\n避免：满仓。',
  chip: '方向：震荡｜置信度：中'
}

function asker(calls: string[], overrides: Readonly<Record<string, string>> = {}) {
  return vi.fn(async ({ messages }: { messages: readonly { content: string }[] }) => {
    const asked = messages.map(message => message.content).join('\n')
    const id = asked.includes('用一句话说清今天') ? 'conclusion'
      : asked.includes('凭什么这么说') ? 'reasoning'
        : asked.includes('给一句**预期判断**') ? 'judgement'
          : asked.includes('再给一个下一轮观察点') ? 'watch'
            : asked.includes('给**一条操作建议**') ? 'action'
              : asked.includes('现在钱贵不贵、松不松') ? 'story'
                : asked.includes('两条腿分开说') ? 'flow'
                  : asked.includes('这是持续还是一次性的') ? 'persistence'
                    : asked.includes('资金流和价格是否背离') ? 'divergence'
                      : asked.includes('接下来盯什么') ? 'watch'
                        : asked.includes('该怎么做') ? 'plan' : 'chip'
    calls.push(id)
    return { ok: true as const, text: overrides[id] ?? ANSWERS[id] ?? '' }
  })
}

function profileFor(facts: readonly SessionDialogueEngineFact[]) {
  return decideCapitalQuietDay(facts.map(entry => ({ metric: entry.metric, value: entry.value }))).state === 'quiet'
    ? capitalQuietProfile
    : capitalProfile
}

function run(facts: readonly SessionDialogueEngineFact[], invokeText: ReturnType<typeof asker>) {
  return runSessionDialogueForProfile({
    runId: 'mi-ar-capital-quiet', asOf: AS_OF, facts: [...facts], evidenceRefs: [],
    language: 'zh-CN', profile: profileFor(facts), signal: undefined,
    directionTerms: DIRECTIONS,
    metricName: metric => fundsLedgerReadableNames.metric?.[metric]?.['zh-CN'] ?? metric,
    now: () => AS_OF,
    timeoutMs: 30_000,
    invokeText
  })
}

function sectionOf(
  profile: typeof capitalProfile | typeof capitalQuietProfile,
  answers: Readonly<Partial<Record<string, string>>>,
  key: 'previous' | 'judgement' | 'expectation' | 'plan'
): string {
  return (profile.narrative.sections.find(entry => entry.key === key)?.from ?? [])
    .map(id => answers[id] ?? '')
    .join('\n')
}

describe('资金面平静日短版', () => {
  it('短版题面把三条硬要求写死：主语点名、失效条件、观察点起头', () => {
    const text = capitalQuietQuestions.map(question => question.zh).join('\n')
    expect(text).toContain('主语必须点名')
    expect(text).toContain('失效条件')
    expect(text).toContain('以「下一轮看：」开头')
    expect(text).not.toMatch(/[0-9]+(\.[0-9]+)?%/u)
  })

  it('平静日只问短版七问，四段用短版标题，正文没有自算百分比', async () => {
    const calls: string[] = []
    const result = await run(QUIET_FACTS, asker(calls))
    expect(result.kind).toBe('ok')
    if (result.kind !== 'ok') return
    expect(calls).toEqual(['conclusion', 'reasoning', 'judgement', 'watch', 'action', 'story', 'chip'])
    // 后四问一次都没调：这是「短版」唯一不可假的判据。
    for (const id of ['flow', 'persistence', 'divergence', 'plan']) expect(calls).not.toContain(id)
    expect(result.profileId).toBe('capital-quiet')
    expect(result.answers.conclusion).toBe(ANSWERS.conclusion)
    expect(result.answers.story).toBe(ANSWERS.story)
    expect(sectionOf(capitalQuietProfile, result.answers, 'judgement')).toBe(ANSWERS.reasoning)
    expect(sectionOf(capitalQuietProfile, result.answers, 'expectation')).toContain(ANSWERS.judgement)
    expect(sectionOf(capitalQuietProfile, result.answers, 'expectation')).toContain(ANSWERS.watch)
    expect(sectionOf(capitalQuietProfile, result.answers, 'plan')).toBe(ANSWERS.action)

    const labels = capitalQuietNarrativeSectionLabels['zh-CN']
    expect(labels.previous).toBe('结论')
    expect(labels.judgement).toBe('论据')
    expect(labels.expectation).toBe('判断')
    expect(labels.plan).toBe('操作建议')
    const body = capitalQuietProfile.narrative.sections
      .map(entry => `${labels[entry.key]}\n${sectionOf(capitalQuietProfile, result.answers, entry.key)}`)
      .join('\n')
    expect(body.startsWith('结论\n')).toBe(true)
    expect(body).toContain('论据')
    expect(body).toContain('判断')
    expect(body).toContain('操作建议')
    expect(body).not.toContain('过去 8 小时')
    expect(body).not.toContain('怎么做')
    expect(body).not.toContain('建议：')
    expect(body).not.toMatch(/[0-9]+(\.[0-9]+)?%/u)
    // 这一轮夹具少给了几条资金面读数：缺口要具名（ETF/30 日等），不是空数组。
    expect(result.missingReadings.length).toBeGreaterThan(0)
    expect(result.missingReadings.some(name => name.includes('ETF'))).toBe(true)
  })

  it('那一问没答（空串）：记 story 缺口，不带出故事', async () => {
    const calls: string[] = []
    const result = await run(QUIET_FACTS, asker(calls, { story: '' }))
    expect(result.kind).toBe('ok')
    if (result.kind !== 'ok') return
    expect(result.gaps.some(gap => gap.questionId === 'story')).toBe(true)
  })

  it('时间窗口词不算数字：动作段写「7 日累计」照发', async () => {
    const result = await run(QUIET_FACTS, asker([], { action: '先不动，等下一轮稳定币 7 日累计的方向、以及 24 小时读数确认。' }))
    expect(result.kind).toBe('ok')
    if (result.kind !== 'ok') return
    expect(result.answers.action).toContain('7 日累计')
  })

  it('动作段写了数字也照发（不再按写法拦）', async () => {
    const result = await run(QUIET_FACTS, asker([], { action: '跌 −0.5% 再进，先减半。' }))
    expect(result.kind).toBe('ok')
    if (result.kind !== 'ok') return
    expect(result.answers.action).toContain('−0.5%')
  })

  it('非平静日走完整五问', async () => {
    const calls: string[] = []
    const result = await run(ACTIVE_FACTS, asker(calls))
    expect(result.kind).toBe('ok')
    if (result.kind !== 'ok') return
    expect(calls).toEqual(['flow', 'persistence', 'divergence', 'watch', 'plan', 'story', 'chip'])
    expect(result.profileId).toBe('capital')
    expect(result.answers.plan).toContain('建议：')
  })

  it('缺 7 日窗口走完整版，绝不判平静', async () => {
    const calls: string[] = []
    const facts = [fact('current-usd', TOTAL), fact('change-1d-usd', TOTAL * -0.0001)]
    const result = await run(facts, asker(calls))
    expect(result.kind).toBe('ok')
    if (result.kind !== 'ok') return
    expect(calls).toContain('flow')
    expect(result.profileId).toBe('capital')
    // 7 日那一段是具名缺口（读不到就是读不到），不是一句「今天很平静」。
    expect(sectionOf(capitalProfile, result.answers, 'judgement')).toContain('这次没拿到')
  })
})
