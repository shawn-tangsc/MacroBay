import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { beginAnalysisRun, endAnalysisRun, resetNewsRunContextForTest } from '@platform/ai/agent/capabilities/runtime'
import { resetAnalysisDiagnosticLog, setAnalysisDiagnosticLog } from '@platform/ai/analysis-run/run/diagnosticLog'
import { createAnalysisInvocation } from '@platform/ai/analysis-run/run/invocation'
import {
  runSessionDialogueForProfile,
  type SessionDialogueEngineFact,
  type SessionDialogueEngineInput
} from '@platform/ai/analysis-run/run/sessionDialogueEngine'

import { DERIVATIVES_DOG_AGENT_ID } from '../agents/roles'
import { positioningProfile } from './positioningProfile'

/**
 * 用户 2026-12-24 定：所有智能体任务每次开始前先开一段干净 part，没有特例；
 * 同一任务内的多问链共用这一段，任务之间不共享（旧段留档不删）。
 *
 * 戌狗这条线（资金费率与永续持仓同用 positioning 档）走平台通用入口
 * `createAnalysisInvocation`：一次分析运行（runId）= 一个任务。这里钉住：
 * 1. 每单第一问之前换一次干净 part，第一问显式发到新段；
 * 2. 链内四问 + 超时重试共用这一段（只有一次换段、同一个 taskId = runId）；
 * 3. 下一单（换一条任务）再换新段，两单 taskId 与段互不相交；
 * 4. 回滚开关 `MACROBAY_FRESH_PART_BEFORE_TASK=0` 时不换段、照常调用。
 */

const AS_OF = '2026-12-07T04:43:00.000Z'
const BOT_ID = `session-${DERIVATIVES_DOG_AGENT_ID}`
const DIRECTIONS = ['偏多', '偏空', '震荡', '暂不判断', '信号冲突'] as const

const fact = (metric: string, value: number | string, unit: string | null, subject = 'BTC'): SessionDialogueEngineFact => ({
  metric, value, unit, subject, observedAt: AS_OF, asOf: AS_OF,
  sourceLabel: '来源', factId: `f-${metric}-${subject}`, evidenceRefId: `e-${metric}-${subject}`
})

const FACTS: readonly SessionDialogueEngineFact[] = [
  fact('open-interest-notional-usd', 5_254_000_000, 'USD', 'BTC'),
  fact('open-interest-change-24h-pct', 1.66, 'percent', 'BTC'),
  fact('open-interest-notional-usd', 3_927_000_000, 'USD', 'ETH'),
  fact('open-interest-change-24h-pct', 5.33, 'percent', 'ETH'),
  fact('funding-rate-percent', 0.007514, 'percent', 'BTC'),
  fact('funding-rate-percent', -0.000422, 'percent', 'ETH'),
  fact('price-return-24h', 3.7, 'percent', 'BTC'),
  fact('price-return-24h', -0.28, 'percent', 'ETH'),
  fact('long-short-ratio-top-position', 1.6476, null, 'BTC'),
  fact('long-short-ratio-top-account', 2.1368, null, 'BTC'),
  fact('long-short-ratio-all-account', 1.9621, null, 'BTC'),
  fact('footprint-densest-low-usd', 44400, 'USD', 'BTC'),
  fact('footprint-densest-high-usd', 44700, 'USD', 'BTC'),
  fact('footprint-densest-share-percent', 12.5, 'percent', 'BTC'),
  fact('footprint-densest-distance-pct', 2.5, 'percent', 'BTC')
]

const ANSWERS: Readonly<Record<string, string>> = {
  previous: 'BTC 新多：别追多；有多单的降杠杆；空仓等 OI 转减。ETH 新多，同法。',
  judgement: 'BTC 新多：持仓 52.54 亿美元、24 小时 +1.66%，价格 24 小时 +3.7%；费率 0.007514% 偏松；大户持仓比 1.6476。ETH 同向。',
  expectation: '下一次结算时间这次没给到（具名缺口）；盯持仓 24 小时 +1.66% 与价格 24 小时 +3.7% 是否同向；强平带距离这次没给到（具名缺口）。',
  plan: '持仓或价格任一转向：由加仓转去杠杆，或价格由涨转跌，就改口。'
}

/** 题面认问（四段标题就是题面开头）；认不出返回 unknown（用例会红）。 */
function questionIdOf(message: string): string {
  if (message.includes('第一段给**建议**')) return 'previous'
  if (message.includes('第二段写**依据（仓位状态）**')) return 'judgement'
  if (message.includes('第三段列**要盯的三件事**')) return 'expectation'
  if (message.includes('第四段写**什么情况下改口**')) return 'plan'
  return 'unknown'
}

function completed(text: string) {
  return {
    outcome: { state: 'completed' as const, runId: 'run-1', text },
    runId: 'run-1', replayed: false, mode: 'terminal' as const, fieldNames: []
  }
}

function portHarness() {
  const order: string[] = []
  const sessions: Array<string | undefined> = []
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
    const questionId = questionIdOf(request.text)
    // 第三问第一次超时：同一 run 内的同问重试必须继续用同一段。
    if (questionId === 'expectation' && !retried) {
      retried = true
      return {
        outcome: { state: 'timeout' as const, runId: 'run-timeout', code: 'dsh-run-timeout' as const },
        runId: 'run-timeout', replayed: false, mode: 'terminal' as const, fieldNames: []
      }
    }
    return completed(ANSWERS[questionId] ?? '')
  })
  return { order, sessions, startFreshPart, invoke }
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
      profile: positioningProfile,
      signal: undefined,
      now: () => AS_OF,
      timeoutMs: 30_000,
      directionTerms: DIRECTIONS,
      metricName: metric => metric,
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

describe('戌狗：每单第一问前换干净 part，链内（含重试）共用，下一单再换', () => {
  it('第一单：换一次段 → 四问 + 重试都发到新段、同一个 taskId', async () => {
    const port = portHarness()
    const author = authorOf(port)
    const taskIds: string[] = []
    const runId = 'mi-ar-positioning-fresh-a'

    const { result } = await runChain({ runId, author, taskIds })

    expect(result.kind).toBe('ok')
    expect(port.order[0]).toBe(`fresh:${BOT_ID}`)
    expect(port.startFreshPart).toHaveBeenCalledTimes(1)
    expect(port.invoke).toHaveBeenCalledTimes(positioningProfile.questions.length + 1)
    expect(new Set(taskIds)).toEqual(new Set([runId]))
    expect(port.sessions).toEqual(
      Array.from({ length: positioningProfile.questions.length + 1 }, () => `fresh-${BOT_ID}-1`)
    )
  })

  it('下一单（换一条任务）：再换一段新段，两单 taskId 与段互不相交', async () => {
    const port = portHarness()
    const author = authorOf(port)
    const taskIdsA: string[] = []
    const taskIdsB: string[] = []
    const runA = 'mi-ar-open-interest-fresh-a'
    const runB = 'mi-ar-funding-rate-fresh-b'

    const first = await runChain({ runId: runA, author, taskIds: taskIdsA })
    const callsAfterFirst = port.invoke.mock.calls.length
    const second = await runChain({ runId: runB, author, taskIds: taskIdsB })

    expect(first.result.kind).toBe('ok')
    expect(second.result.kind).toBe('ok')
    expect(port.startFreshPart).toHaveBeenCalledTimes(2)
    expect(port.order.filter(step => step.startsWith('fresh:'))).toEqual([
      `fresh:${BOT_ID}`,
      `fresh:${BOT_ID}`
    ])
    expect(port.order.indexOf(`fresh:${BOT_ID}`, 1)).toBe(1 + callsAfterFirst)
    expect(port.sessions.slice(callsAfterFirst)).toEqual(
      Array.from({ length: port.invoke.mock.calls.length - callsAfterFirst }, () => `fresh-${BOT_ID}-2`)
    )
    expect(new Set(taskIdsA)).toEqual(new Set([runA]))
    expect(new Set(taskIdsB)).toEqual(new Set([runB]))
    expect(taskIdsB.some(taskId => taskIdsA.includes(taskId))).toBe(false)
  })

  it('回滚开关 MACROBAY_FRESH_PART_BEFORE_TASK=0：不换段、照常调用', async () => {
    process.env.MACROBAY_FRESH_PART_BEFORE_TASK = '0'
    const port = portHarness()
    const author = authorOf(port)
    const taskIds: string[] = []
    const runId = 'mi-ar-positioning-rollback'

    const { result } = await runChain({ runId, author, taskIds })

    expect(result.kind).toBe('ok')
    expect(port.startFreshPart).not.toHaveBeenCalled()
    expect(port.invoke).toHaveBeenCalledTimes(positioningProfile.questions.length + 1)
    expect(port.sessions.every(session => session === undefined)).toBe(true)
    expect(new Set(taskIds)).toEqual(new Set([runId]))
  })
})
