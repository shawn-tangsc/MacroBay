import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { beginAnalysisRun, endAnalysisRun, resetNewsRunContextForTest } from '@platform/ai/agent/capabilities/runtime'
import { resetAnalysisDiagnosticLog, setAnalysisDiagnosticLog } from '@platform/ai/analysis-run/run/diagnosticLog'
import { createAnalysisInvocation } from '@platform/ai/analysis-run/run/invocation'
import {
  runSessionDialogueForProfile,
  type SessionDialogueEngineFact,
  type SessionDialogueEngineInput
} from '@platform/ai/analysis-run/run/sessionDialogueEngine'

import { SENTIMENT_TIGER_AGENT_ID } from '../agents/roles'
import { fearGreedBandLabels } from '../contracts'
import { fearGreedProfile } from './fearGreedProfile'
import { fearGreedSelfReview } from './selfReview'

/**
 * 用户 2026-12-24 定：所有智能体任务每次开始前先开一段干净 part，没有特例；
 * 同一任务内的多问链共用这一段，任务之间不共享（旧段留档不删）。
 *
 * 寅虎这条线走平台通用入口（`createAnalysisInvocation`）：一次分析运行（runId）= 一个任务。
 * 这里钉住经平台真实换段路径的四件事：
 * 1. 每单第一问之前换一次干净 part，且第一问显式发到换出来的新段；
 * 2. 链内六问 + 超时重试 + 恐贪自审回合都共用这一段（只有一次换段、同一个 taskId = runId）；
 * 3. 下一单再换一次新段，两单的 taskId 与段互不相交；
 * 4. 回滚开关 `MACROBAY_FRESH_PART_BEFORE_TASK=0` 时不换段、照常调用。
 *
 * 自审回合的 taskId 由本线 `fearGreedSelfReview` 自己给（`taskId: input.run.id`）：
 * 如果它改成别的 id，自审就会脱离本单这一段（平台按新任务判 `skip-active`），本用例会红。
 */

const AS_OF = '2026-12-07T00:00:00.000Z'
const BOT_ID = `session-${SENTIMENT_TIGER_AGENT_ID}`
const DIRECTIONS = ['偏多', '偏空', '震荡', '暂不判断', '信号冲突'] as const

const fact = (metric: string, value: string | number, unit: string | null = null, subject = 'market'): SessionDialogueEngineFact => ({
  metric,
  value,
  unit,
  observedAt: AS_OF,
  asOf: AS_OF,
  subject,
  sourceLabel: '快照',
  factId: `f-${metric}`,
  evidenceRefId: `e-${metric}`
})

const FACTS: readonly SessionDialogueEngineFact[] = [
  fact('fear-greed-index', 6, 'score'),
  fact('fear-greed-band', 'extreme-fear'),
  fact('fear-greed-previous-band', 'fear'),
  fact('fear-greed-change-points', -15, 'points'),
  fact('fear-greed-band-streak-days', 3, 'days'),
  fact('option-skew-risk-reversal-points', 17.9, 'points', 'BTC'),
  fact('funding-rate-percent', 0.01, 'percent', 'BTC'),
  fact('etf-net-flow-usd', -12000000, 'USD', 'BTC'),
  fact('current-usd', 160000000000, 'USD', 'stablecoins'),
  fact('news-sentiment', 'negative'),
  fact('price-return-24h', -3.2, 'percent', 'BTC'),
  fact('price-return-3d', -5.1, 'percent', 'BTC')
]

const ANSWERS: Readonly<Record<string, string>> = {
  previous: '指数 6，落在极度恐惧档；比上一份降了 15 点，是换了档，这档里连续待了 3 天。',
  judgement: '六路：指数在极度恐惧、保费走高、费率 0.01% 偏紧、ETF 当日净流出、稳定币水平下降、舆情偏空；其中费率与舆情分歧。',
  divergence: '价格 24 小时跌 3.2%、3 天跌 5.1%：跌了才怕。',
  expectation: '阶段：出清。看到指数回到中性档、保费收窄才算转折。',
  plan: '这份情绪对持仓意味着先别加。\n建议：先不动，等确认。\n避免：不追第一根放量。',
  chip: '方向：偏空｜置信度：中'
}

/** 题面认问：与 `fearGreedDialogue.test.ts` 同一套；认不出返回 unknown（用例会红）。 */
function questionIdOf(message: string): string {
  if (message.includes('现在是什么状态')) return 'previous'
  if (message.includes('六路证据一致吗')) return 'judgement'
  if (message.includes('价格有没有印证')) return 'divergence'
  if (message.includes('现在处在什么阶段')) return 'expectation'
  if (message.includes('该怎么做')) return 'plan'
  if (message.includes('只回答一行')) return 'chip'
  return 'unknown'
}

function completed(text: string) {
  return {
    outcome: { state: 'completed' as const, runId: 'run-1', text },
    runId: 'run-1', replayed: false, mode: 'terminal' as const, fieldNames: []
  }
}

/** 假端口：记下换段与每次调用的先后顺序、sessionId、发送文本。 */
function portHarness() {
  const order: string[] = []
  const sessions: Array<string | undefined> = []
  const texts: string[] = []
  let freshCount = 0
  let retried = false
  const startFreshPart = vi.fn(async (input: { botId: string }) => {
    freshCount += 1
    order.push(`fresh:${input.botId}`)
    return { state: 'started' as const, sessionId: `fresh-${input.botId}-${freshCount}` }
  })
  const invoke = vi.fn(async (request: { botId: string; sessionId?: string; text: string }) => {
    order.push(`call:${request.botId}`)
    sessions.push(request.sessionId)
    texts.push(request.text)
    // 自审那一回合（六问之后的额外一次调用）回 pass。
    if (request.text.includes('审自己写的这四段')) return completed('{"verdict":"pass","issues":[]}')
    const questionId = questionIdOf(request.text)
    // 第三问第一次超时：同一 run 内的同问重试必须继续用同一段。
    if (questionId === 'divergence' && !retried) {
      retried = true
      return {
        outcome: { state: 'timeout' as const, runId: 'run-timeout', code: 'dsh-run-timeout' as const },
        runId: 'run-timeout', replayed: false, mode: 'terminal' as const, fieldNames: []
      }
    }
    return completed(ANSWERS[questionId] ?? '')
  })
  return { order, sessions, texts, startFreshPart, invoke }
}

function authorOf(port: ReturnType<typeof portHarness>) {
  return createAnalysisInvocation({
    resolveRuntime: async () => ({ botId: BOT_ID, port: { startFreshPart: port.startFreshPart, invoke: port.invoke } as never }),
    timeoutMs: 1_000,
    buildTaskMessages: () => []
  })
}

async function runChain(input: {
  runId: string
  author: ReturnType<typeof authorOf>
  taskIds: string[]
}) {
  const invokeText: NonNullable<SessionDialogueEngineInput['invokeText']> = vi.fn(async (request) => {
    input.taskIds.push(request.taskId)
    return input.author.invokeText(request)
  })
  beginAnalysisRun(input.runId)
  try {
    const result = await runSessionDialogueForProfile({
      runId: input.runId,
      asOf: AS_OF,
      facts: [...FACTS],
      evidenceRefs: [],
      language: 'zh-CN',
      profile: fearGreedProfile,
      signal: undefined,
      now: () => AS_OF,
      timeoutMs: 30_000,
      directionTerms: DIRECTIONS,
      metricName: metric => metric,
      valueName: (metric, value) => (metric === 'fear-greed-band' || metric === 'fear-greed-previous-band')
        && typeof value === 'string'
        ? fearGreedBandLabels[value as keyof typeof fearGreedBandLabels]
        : undefined,
      selfReview: fearGreedSelfReview,
      invokeText
    })
    return { result, invokeText }
  } finally {
    endAnalysisRun(input.runId)
  }
}

const envBackup: Record<string, string | undefined> = {}

beforeEach(() => {
  for (const key of ['MACROBAY_FRESH_PART_BEFORE_TASK', 'MACROBAY_FRESH_PART_AFTER_NEWS']) {
    envBackup[key] = process.env[key]
    delete process.env[key]
  }
  setAnalysisDiagnosticLog(() => undefined)
})

afterEach(() => {
  resetNewsRunContextForTest()
  resetAnalysisDiagnosticLog()
  for (const [key, value] of Object.entries(envBackup)) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
})

describe('寅虎：每单第一问前换干净 part，链内（含自审与重试）共用，下一单再换', () => {
  it('第一单：换一次段 → 六问 + 重试 + 自审都发到新段、同一个 taskId', async () => {
    const port = portHarness()
    const author = authorOf(port)
    const taskIds: string[] = []
    const runId = 'mi-ar-fear-greed-fresh-a'

    const { result } = await runChain({ runId, author, taskIds })

    expect(result.kind).toBe('ok')
    // 第一问之前先换段，且只换一次。
    expect(port.order[0]).toBe(`fresh:${BOT_ID}`)
    expect(port.startFreshPart).toHaveBeenCalledTimes(1)
    expect(port.startFreshPart.mock.calls[0]?.[0]).toMatchObject({ botId: BOT_ID })
    // 六问 + 一次超时重试 + 一次自审 = 八次调用，全部落在同一个任务里。
    expect(port.invoke).toHaveBeenCalledTimes(fearGreedProfile.questions.length + 2)
    expect(taskIds).toHaveLength(fearGreedProfile.questions.length + 2)
    expect(new Set(taskIds)).toEqual(new Set([runId]))
    // 自审确实跑了（不是被跳过）。
    expect(port.texts.some(text => text.includes('审自己写的这四段'))).toBe(true)
    // 每次调用都显式发到第一问前换出来的那一段。
    expect(port.sessions).toEqual(Array.from({ length: port.invoke.mock.calls.length }, () => `fresh-${BOT_ID}-1`))
  })

  it('下一单：结束上一单后，第一问前再换一段新段；两单 taskId 与段互不相交', async () => {
    const port = portHarness()
    const author = authorOf(port)
    const taskIdsA: string[] = []
    const taskIdsB: string[] = []
    const runA = 'mi-ar-fear-greed-fresh-a'
    const runB = 'mi-ar-fear-greed-fresh-b'

    const first = await runChain({ runId: runA, author, taskIds: taskIdsA })
    const callsAfterFirst = port.invoke.mock.calls.length
    const second = await runChain({ runId: runB, author, taskIds: taskIdsB })

    expect(first.result.kind).toBe('ok')
    expect(second.result.kind).toBe('ok')
    // 每一单各换一次。
    expect(port.startFreshPart).toHaveBeenCalledTimes(2)
    expect(port.order.filter(step => step.startsWith('fresh:'))).toEqual([
      `fresh:${BOT_ID}`,
      `fresh:${BOT_ID}`
    ])
    // 第二单第一问之前才换段，不在第一单链内换。
    const secondFreshAt = port.order.indexOf(`fresh:${BOT_ID}`, 1)
    expect(secondFreshAt).toBe(1 + callsAfterFirst)
    // 第二单的调用全部发到第二段。
    expect(port.sessions.slice(callsAfterFirst)).toEqual(
      Array.from({ length: port.invoke.mock.calls.length - callsAfterFirst }, () => `fresh-${BOT_ID}-2`)
    )
    // 任务之间不共享 taskId。
    expect(new Set(taskIdsA)).toEqual(new Set([runA]))
    expect(new Set(taskIdsB)).toEqual(new Set([runB]))
    expect(taskIdsB.some(taskId => taskIdsA.includes(taskId))).toBe(false)
  })

  it('回滚开关 MACROBAY_FRESH_PART_BEFORE_TASK=0：不换段、照常调用', async () => {
    process.env.MACROBAY_FRESH_PART_BEFORE_TASK = '0'
    const port = portHarness()
    const author = authorOf(port)
    const taskIds: string[] = []
    const runId = 'mi-ar-fear-greed-rollback'

    const { result } = await runChain({ runId, author, taskIds })

    expect(result.kind).toBe('ok')
    expect(port.startFreshPart).not.toHaveBeenCalled()
    expect(port.invoke).toHaveBeenCalledTimes(fearGreedProfile.questions.length + 2)
    expect(port.sessions.every(session => session === undefined)).toBe(true)
    expect(new Set(taskIds)).toEqual(new Set([runId]))
  })
})
