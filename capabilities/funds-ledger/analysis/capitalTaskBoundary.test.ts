import { describe, expect, it, vi } from 'vitest'

import {
  runSessionDialogueForProfile,
  type SessionDialogueEngineFact
} from '@platform/ai/analysis-run/run/sessionDialogueEngine'

import { decideCapitalQuietDay } from './capitalQuietDay'
import { capitalProfile } from './capitalProfile'
import { capitalQuietProfile } from './capitalQuietProfile'

/**
 * 用户 2026-12-24 定：每次智能体任务开始前先开一段干净 part；同一任务内的多问链共用这一段，
 * 任务之间不共享。资金面一单 = 一次分析运行（runId）= 一条多问链。
 *
 * 平台按 taskId 记账换段：只有整条链（完整档七问、平静日短版七问、ETF 链）的每问都带**同一个
 * taskId（= runId）**，运行开始前换的那一次 part 才会被整条链共用，而不是每问各换一次把前文洗掉。
 * 资金面没有 selfReview 钩子，也因早对话接管而没有结构化修复轮；同一 run 内的复问只有单问
 * timeout 重试——这里一并钉住它也沿用同一个 taskId。
 */

const AS_OF = '2026-12-07T00:00:00.000Z'
const DIRECTIONS = ['偏多', '偏空', '震荡', '暂不判断', '信号冲突'] as const

const STABLECOIN_RUN_ID = 'mi-ar-capital-task-boundary'
const QUIET_RUN_ID = 'mi-ar-capital-quiet-task-boundary'
const ETF_RUN_ID = 'mi-ar-etf-flows-task-boundary'

const FACT_TIME = '2026-12-05T00:00:00.000Z'

function fact(metric: string, value: number, unit: string, subject: string, observedAt = AS_OF): SessionDialogueEngineFact {
  return {
    metric, value, unit, observedAt, asOf: AS_OF, subject, sourceLabel: '资金面',
    factId: `f-${metric}-${subject}`, evidenceRefId: `e-${metric}-${subject}`
  }
}

const ACTIVE_FACTS: readonly SessionDialogueEngineFact[] = [
  fact('current-usd', 300_000_000_000, 'USD', '稳定币'),
  fact('change-1d-usd', -1_800_000_000, 'USD', '稳定币'),
  fact('change-7d-usd', -4_200_000_000, 'USD', '稳定币'),
  fact('change-30d-usd', -8_000_000_000, 'USD', '稳定币'),
  fact('etf-net-flow-usd', -500_000_000, 'USD', 'BTC', FACT_TIME),
  fact('etf-net-flow-usd', -200_000_000, 'USD', 'ETH', FACT_TIME),
  fact('etf-net-flow-3d-usd', -900_000_000, 'USD', 'BTC'),
  fact('etf-net-flow-5d-usd', -1_500_000_000, 'USD', 'BTC'),
  fact('etf-net-flow-20d-usd', -3_000_000_000, 'USD', 'BTC'),
  fact('price-return-24h', -1.2, 'percent', 'BTC'),
  fact('price-return-3d', -2.4, 'percent', 'BTC'),
  fact('relative-return-2h', 0.1, 'percent', 'BTC'),
  fact('divergence-flows-price', 1, 'count', 'divergence')
]

const QUIET_FACTS: readonly SessionDialogueEngineFact[] = [
  fact('current-usd', 300_000_000_000, 'USD', '稳定币'),
  fact('change-1d-usd', -840_000_000, 'USD', '稳定币'),
  fact('change-7d-usd', -2_790_000_000, 'USD', '稳定币')
]

const ANSWERS: Readonly<Record<string, string>> = {
  flow: '稳定币总供给 3000 亿美元、最近一个完整 UTC 日减少 18 亿美元；ETF 截至 2026-12-05 净流出，两条腿分开说。',
  persistence: '长窗口与当日同向，这是持续的；单日不算趋势，1 日只做脚注。',
  divergence: '价格回落而资金流出，这次判出背离；只按本次读数说，不推断价格往哪走。',
  watch: '下一轮看：稳定币总供给与 ETF 净流的方向。',
  plan: '局面是钱在离开。\n建议：分批建仓，不追第一天的大额流出。\n避免：满仓。',
  conclusion: '稳定币总量今天几乎没动，最近一个完整 UTC 日净减 8.4 亿美元。',
  reasoning: '1 日净减 8.4 亿美元，7 日累计净流出 27.9 亿美元；长窗口跟上了当日。ETF 那条腿这次没读到。',
  judgement: '只要 7 日还在流出，上行的弹药就在变少；7 日转正这条判断作废。',
  action: '先不动，等下一轮读数确认。',
  story: '钱不紧：信用利差平稳、美元融资也没有收紧。',
  chip: '方向：偏空｜置信度：中'
}

function questionIdOf(prompt: string): string {
  if (prompt.includes('用一句话说清今天')) return 'conclusion'
  if (prompt.includes('凭什么这么说')) return 'reasoning'
  if (prompt.includes('给一句**预期判断**')) return 'judgement'
  if (prompt.includes('再给一个下一轮观察点')) return 'watch'
  if (prompt.includes('给**一条操作建议**')) return 'action'
  if (prompt.includes('两条腿分开说')) return 'flow'
  if (prompt.includes('这是持续还是一次性的')) return 'persistence'
  if (prompt.includes('资金流和价格是否背离')) return 'divergence'
  if (prompt.includes('接下来盯什么')) return 'watch'
  if (prompt.includes('该怎么做')) return 'plan'
  if (prompt.includes('现在钱贵不贵、松不松')) return 'story'
  if (prompt.includes('只回答一行：方向')) return 'chip'
  return 'unknown'
}

/** 记录每次 invokeText 的 taskId；可在指定问题第一次调用时返回 timeout 触发同问重试。 */
function asker(input: {
  taskIds: string[]
  retryOnceOn?: string
}) {
  let retried = false
  return vi.fn(async (request: { taskId: string; messages: readonly { content: string }[] }) => {
    input.taskIds.push(request.taskId)
    const prompt = request.messages.map(message => message.content).join('\n')
    const questionId = questionIdOf(prompt)
    if (input.retryOnceOn !== undefined && questionId === input.retryOnceOn && !retried) {
      retried = true
      return { ok: false as const, errorCode: 'timeout' }
    }
    return { ok: true as const, text: ANSWERS[questionId] ?? '' }
  })
}

function profileFor(facts: readonly SessionDialogueEngineFact[]) {
  return decideCapitalQuietDay(facts.map(entry => ({ metric: entry.metric, value: entry.value }))).state === 'quiet'
    ? capitalQuietProfile
    : capitalProfile
}

async function run(input: {
  runId: string
  facts: readonly SessionDialogueEngineFact[]
  taskIds: string[]
  retryOnceOn?: string
}) {
  const invokeText = asker({
    taskIds: input.taskIds,
    ...(input.retryOnceOn === undefined ? {} : { retryOnceOn: input.retryOnceOn })
  })
  const result = await runSessionDialogueForProfile({
    runId: input.runId,
    asOf: AS_OF,
    facts: [...input.facts],
    evidenceRefs: [],
    language: 'zh-CN',
    profile: profileFor(input.facts),
    signal: undefined,
    now: () => AS_OF,
    timeoutMs: 30_000,
    directionTerms: DIRECTIONS,
    metricName: metric => metric,
    invokeText
  })
  return { result, invokeText }
}

describe('资金面一单 = 一条链：七问与重试共用一个 taskId', () => {
  it('完整档七问：每次 invokeText 都带 runId，单问 timeout 重试也不换', async () => {
    const taskIds: string[] = []
    const { result, invokeText } = await run({
      runId: STABLECOIN_RUN_ID,
      facts: ACTIVE_FACTS,
      taskIds,
      retryOnceOn: 'watch'
    })

    expect(result.kind).toBe('ok')
    if (result.kind !== 'ok') return
    expect(result.profileId).toBe('capital')
    // 七问 + 「下一轮看什么」一次超时重试 = 八次调用；重试是同一 run 里的复问，不换段。
    expect(taskIds).toHaveLength(capitalProfile.questions.length + 1)
    expect(invokeText).toHaveBeenCalledTimes(capitalProfile.questions.length + 1)
    expect(new Set(taskIds)).toEqual(new Set([STABLECOIN_RUN_ID]))
  })

  it('平静日短版七问：同样每次带 runId', async () => {
    const taskIds: string[] = []
    expect(decideCapitalQuietDay(QUIET_FACTS.map(entry => ({ metric: entry.metric, value: entry.value }))).state).toBe('quiet')

    const { result } = await run({ runId: QUIET_RUN_ID, facts: QUIET_FACTS, taskIds })

    expect(result.kind).toBe('ok')
    if (result.kind !== 'ok') return
    expect(result.profileId).toBe('capital-quiet')
    expect(taskIds).toHaveLength(capitalQuietProfile.questions.length)
    expect(new Set(taskIds)).toEqual(new Set([QUIET_RUN_ID]))
  })

  it('ETF 链（同 capital 档）一单一条链，且与稳定币一单的 taskId 不同（任务之间不共享）', async () => {
    const stablecoinTaskIds: string[] = []
    const etfTaskIds: string[] = []

    const stablecoin = await run({ runId: STABLECOIN_RUN_ID, facts: ACTIVE_FACTS, taskIds: stablecoinTaskIds })
    const etf = await run({ runId: ETF_RUN_ID, facts: ACTIVE_FACTS, taskIds: etfTaskIds })

    expect(stablecoin.result.kind).toBe('ok')
    expect(etf.result.kind).toBe('ok')
    expect(new Set(etfTaskIds)).toEqual(new Set([ETF_RUN_ID]))
    expect(new Set(stablecoinTaskIds)).toEqual(new Set([STABLECOIN_RUN_ID]))
    expect(etfTaskIds.some(taskId => stablecoinTaskIds.includes(taskId))).toBe(false)
  })
})
