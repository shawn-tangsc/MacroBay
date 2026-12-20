import { describe, expect, it, vi } from 'vitest'

import { capitalQuietQuestions } from '../analysis-runtime/analysisSessionDialoguePrototype'
import { capitalProfile, sessionProfileOf } from '../analysis-runtime/analysisSessionProfiles'
import { capitalQuietProfile } from '@capabilities/funds-ledger/browser'
import { runSessionOpenDialogueForRun, type SessionDialogueExecutionInput } from '../analysis-runtime/analysisSessionDialogueExecution'
import { dialogueRecordOf } from '../analysis-runtime/analysisSessionDialogueRecord'
import { sessionNarrativeBodyOf } from '../analysis-runtime/analysisSessionDialoguePrototype'

/**
 * 平静日短版走通（用户 2026-12-08 定：**每天一次分析雷打不动，平静日只是写短**）。
 *
 * 四件事各对应一个读者能看见的差别：
 * 1. 平静夹具 → **只问三问**（结论、观察点、芯片），Q2–Q5 一次都不调；
 * 2. 非平静夹具 → 五问照跑（把噪音带改小必须红）；
 * 3. 缺 7 日窗口 → 走完整版（读不到不等于平静）；
 * 4. 短版正文里没有自算百分比（百分比没有出处，现有校验会拒收）。
 */
const AS_OF = '2026-12-08T00:30:00.000Z'
const TOTAL = 300_000_000_000

type FactIn = SessionDialogueExecutionInput['facts'][number]
const fact = (metric: string, value: number): FactIn => ({
  metric, value, unit: 'USD', observedAt: AS_OF, asOf: AS_OF, subject: '稳定币', sourceLabel: '资金面', factId: `f-${metric}`, evidenceRefId: `e-${metric}`
})

/** 平静：1 日 −0.28%、7 日 −0.93%，都在噪音带里。 */
const QUIET_FACTS: readonly FactIn[] = [fact('current-usd', TOTAL), fact('change-1d-usd', TOTAL * -0.0028), fact('change-7d-usd', TOTAL * -0.0093)]
/**
 * 非平静：1 日 −5%，远超 0.3%。
 *
 * 把五问要的读数都摆齐（7 日、ETF 逐日与 5/20 日累计、价格与背离判定），这样「五问都问了」
 * 才是断言本身，而不是被切片为空、静默写缺口蒙过去。
 */
const ACTIVE_FACTS: readonly FactIn[] = [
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
    const asked = messages.map(message => message.content).join('\n').split('## 这一问：').pop() ?? ''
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

function run(facts: readonly FactIn[], invokeText: ReturnType<typeof asker>) {
  return runSessionOpenDialogueForRun({
    runId: 'mi-ar-capital-quiet', asOf: AS_OF, facts: [...facts], evidenceRefs: [],
    language: 'zh-CN', profile: capitalProfile, signal: undefined, now: () => AS_OF, invokeText
  })
}

describe('资金面平静日短版', () => {
  it('短版题面把三条硬要求写死：主语点名、失效条件、观察点起头', () => {
    const text = capitalQuietQuestions.map(question => question.zh).join('\n')
    // 用户 2026-12-07 原话：「第一句说结论……后面论证……最后给个预期判断」——三条缺一条就是「没头没尾」。
    expect(text).toContain('主语必须点名')
    expect(text).toContain('失效条件')
    expect(text).toContain('以「下一轮看：」开头')
    // 题面里不许出现百分比写法：快照没有百分比，写出来就是自算。
    expect(text).not.toMatch(/[0-9]+(\.[0-9]+)?%/u)
  })

  it('平静日问六问（结论/依据/判断/观察点/操作建议/芯片），记录里能看出是短版，正文四段', async () => {
    const calls: string[] = []
    const result = await run(QUIET_FACTS, asker(calls))
    expect(result.kind).toBe('ok')
    expect(calls).toEqual(['conclusion', 'reasoning', 'judgement', 'watch', 'action', 'story', 'chip'])
    // 后四问一次都没调：这是「短版」唯一不可假的判据。
    for (const id of ['flow', 'persistence', 'divergence', 'plan']) expect(calls).not.toContain(id)

    if (result.kind !== 'ok') return
    /**
     * 记录必须按**实际用了哪一档**建（2026-12-07 真机那次：执行层换了短版，记录却拿完整版找答案，
     * `conclusion` 不存在 → 整条结论落成「这次没拿到」，只有两边都有的 `watch` 活下来）。
     * 这里故意跟编排器同一行写法：用执行层回报的 `profileId`，不是入参。
     */
    expect(result.profileId).toBe('capital-quiet')
    const record = dialogueRecordOf({ dialogue: result, profile: sessionProfileOf(result.profileId) })
    expect(record.value.sessionNarrative.quiet).toBe(true)
    expect(record.value.conclusion.summary).toBe(ANSWERS.conclusion)
    // 两段故意留空：不是缺口句（缺口句会说「这次没拿到」，那是骗读者）。
    // 操作建议那一段：短版也要有（用户 2026-12-07 点名「缺了动作」）。
    expect(record.value.sessionNarrative.plan).toBe(ANSWERS.action)
    // 「一句话故事」：原样透传模型那一问，代码一个字不改、不拼（用户 2026-12-13）。
    expect(record.value.fundsStory).toBe(ANSWERS.story)
    // 这一轮夹具少给了几条资金面读数（30 日变化、ETF 净流入…）：缺口要**具名**记下来，
    // 不是空数组（「没给到」与「市场没有」必须分开）。段级缺口仍不记——quiet 档空段是跳过。
    expect(record.value.conclusion.dataGaps).toHaveLength(1)
    expect(record.value.conclusion.dataGaps[0]).toContain('这次没给到的读数')
    expect(record.value.conclusion.dataGaps[0]).toContain('ETF 净流入')
    expect(record.value.sessionPlan).toEqual({ suggested: '', avoid: '' })

    const body = sessionNarrativeBodyOf(record.value as unknown as Parameters<typeof sessionNarrativeBodyOf>[0]) ?? ''
    expect(body.startsWith('结论\n')).toBe(true)
    expect(body).toContain('论据')
    expect(body).toContain('判断')
    expect(body).toContain('操作建议')
    // 四段结构：结论 → 论证 → 预期判断（观察点并入第三段）。
    expect(record.value.sessionNarrative.judgement).toBe(ANSWERS.reasoning)
    expect(record.value.sessionNarrative.expectation).toContain(ANSWERS.judgement)
    expect(record.value.sessionNarrative.expectation).toContain(ANSWERS.watch)
    // `dataGaps` 为空时，任何一段都不许出现「这次没拿到」——那是「读不到」，不是「故意没写」。
    for (const section of [body]) expect(section).not.toContain('这次没拿到')
    // 短版不印动作、不印盘口标题。
    expect(body).not.toContain('怎么做')
    expect(body).not.toContain('建议：')
    expect(body).not.toContain('过去 8 小时')
    // 正文里没有自算百分比：百分比在快照里没有出处，出现就会被 `untracedProseNumber` 拒收。
    expect(body).not.toMatch(/[0-9]+(\.[0-9]+)?%/u)
  })

  it('那一问没答（空串）：不带 fundsStory，卡上整行不画；运行照常成功', async () => {
    const calls: string[] = []
    const result = await run(QUIET_FACTS, asker(calls, { story: '' }))
    expect(result.kind).toBe('ok')
    if (result.kind !== 'ok') return
    const record = dialogueRecordOf({ dialogue: result, profile: sessionProfileOf(result.profileId) })
    // 会话层会把「没答」写成语数缺口（「这次没拿到…」）；它不能变成卡上那句故事。
    expect(result.gaps?.some(gap => gap.questionId === 'story')).toBe(true)
    expect(record.value.fundsStory).toBeUndefined()
  })

  it('时间窗口词不算数字：动作段写「7 日累计」照发', async () => {
    // 用户 2026-12-07 真机：模型写「等下一轮稳定币 7 日累计的方向」，被当成数字整段扔了。
    // 窗口词（7 日 / 24 小时）不是点位，这一段必须留下。
    const result = await run(QUIET_FACTS, asker([], { action: '先不动，等下一轮稳定币 7 日累计的方向、以及 24 小时读数确认。' }))
    expect(result.kind).toBe('ok')
    if (result.kind !== 'ok') return
    const record = dialogueRecordOf({ dialogue: result, profile: sessionProfileOf(result.profileId) })
    expect(record.value.sessionNarrative.plan).toContain('7 日累计')
    expect(record.value.conclusion.dataGaps.join('')).not.toContain('动作那一段出现了数字')
  })

  it('动作段写了数字也照发（不再按写法拦，用户 2026-12-10）', async () => {
    // 从前这条是「动作段出现数字 → 按缺口处理」。用户 2026-12-09/10 定：**只有形状能判失败**，
    // 内容对不上只记录。所以正文原样保留，不再替换成兜底句。
    const result = await run(QUIET_FACTS, asker([], { action: '跌 −0.5% 再进，先减半。' }))
    expect(result.kind).toBe('ok')
    if (result.kind !== 'ok') return
    const record = dialogueRecordOf({ dialogue: result, profile: sessionProfileOf(result.profileId) })
    // 正文原样留着：−0.5% 不被换掉、也不被当成缺口句。
    expect(record.value.sessionNarrative.plan).toContain('−0.5%')
    expect(record.value.conclusion.dataGaps.join('')).not.toContain('动作那一段出现了数字')
  })

  it('非平静日走完整五问（把噪音带改小这条必须红）', async () => {
    const calls: string[] = []
    const result = await run(ACTIVE_FACTS, asker(calls))
    expect(result.kind).toBe('ok')
    expect(calls).toEqual(['flow', 'persistence', 'divergence', 'watch', 'plan', 'story', 'chip'])
    if (result.kind !== 'ok') return
    // 非平静日走完整版：执行层回报的就是入参那一档。
    expect(result.profileId).toBe('capital')
    const record = dialogueRecordOf({ dialogue: result, profile: sessionProfileOf(result.profileId) })
    expect(record.value.sessionNarrative.quiet).toBeUndefined()
    expect(sessionNarrativeBodyOf(record.value as unknown as Parameters<typeof sessionNarrativeBodyOf>[0])).toContain('建议：')
  })

  it('缺 7 日窗口走完整版，绝不判平静', async () => {
    const calls: string[] = []
    // 1 日只有 −0.01%，看着极平静；但 7 日读数缺席——按「读不到」处理，走完整版。
    const facts = [fact('current-usd', TOTAL), fact('change-1d-usd', TOTAL * -0.0001)]
    const result = await run(facts, asker(calls))
    expect(result.kind).toBe('ok')
    if (result.kind !== 'ok') return
    // 完整版的第一问被调到；短版没有这一问。
    expect(calls).toContain('flow')
    const record = dialogueRecordOf({ dialogue: result, profile: capitalProfile })
    expect(record.value.sessionNarrative.quiet).toBeUndefined()
    // 7 日那一段是**具名缺口**（读不到就是读不到），不是一句「今天很平静」。
    expect(String(record.value.sessionNarrative.judgement)).toContain('这次没拿到')
  })
})
