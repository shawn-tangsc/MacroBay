import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { FreshPartOutcome } from '@platform/ai/agent/capabilities/invocation'
import { resetAnalysisDiagnosticLog, setAnalysisDiagnosticLog } from '@platform/ai/analysis-run/run/diagnosticLog'
import { createAnalysisInvocation } from './invocation'
import { inAuthorConversationLane } from './authorLane'
import {
  analysisAuthorFor,
  configureAnalysisAuthors,
  registerAnalysisAuthorForRole,
  resetAnalysisAuthors
} from './authors'
import {
  beginAnalysisRun,
  beginAnalysisToolLedger,
  endAnalysisToolLedger,
  endAnalysisRun,
  resetNewsRunContextForTest,
  wrapToolWithAnalysisBudget
} from '@platform/ai/agent/capabilities/runtime'

/**
 * 新闻分析：换 part 只发生在**上一单整条链结束之后、下一单第一问之前**。
 *
 * 2026-12-13 真库事故：多问链 taskId 是 `${runId}:q1`、`:q2`，按 taskId 记账会在链中间换掉会话，
 * 后几问落进没有前文的新 part，模型只能寒暄。现在按 runId 记账，并由新闻轮次接线 begin/end；
 * 链中途、或另一条链在跑，一律不换。
 */

type StartResult = FreshPartOutcome

function harness(input: {
  start?: () => Promise<StartResult>
  enabled?: boolean
  botId?: string
} = {}) {
  const order: string[] = []
  const requests: Array<{ idempotencyKey: string; sessionId?: string }> = []
  const startFreshPart = vi.fn(async (_request: { botId: string; signal?: AbortSignal }): Promise<StartResult> => {
    order.push('fresh')
    return input.start?.() ?? { state: 'started' as const, sessionId: 'session-fresh' }
  })
  const invoke = vi.fn(async (request: { idempotencyKey: string; sessionId?: string }) => {
    order.push(`call:${request.idempotencyKey}`)
    requests.push({ idempotencyKey: request.idempotencyKey, ...(request.sessionId === undefined ? {} : { sessionId: request.sessionId }) })
    return {
      outcome: { state: 'completed' as const, runId: 'run-1', text: '{}' },
      runId: 'run-1', replayed: false, mode: 'terminal' as const, fieldNames: []
    }
  })
  const author = createAnalysisInvocation({
    resolveRuntime: async () => ({ botId: input.botId ?? 'session-monkey', port: { startFreshPart, invoke } as never }),
    timeoutMs: 1_000,
    buildTaskMessages: () => [],
    ...(input.enabled === false ? { freshPartBeforeRun: false } : {})
  })
  return { author, order, requests, startFreshPart, invoke }
}

const ask = (taskId: string) => ({ taskId, messages: [], parse: (value: unknown) => value })

beforeEach(() => setAnalysisDiagnosticLog(() => undefined))
afterEach(() => {
  endAnalysisToolLedger()
  resetNewsRunContextForTest()
  resetAnalysisDiagnosticLog()
  resetAnalysisAuthors()
  configureAnalysisAuthors(undefined)
  delete process.env.MACROBAY_FRESH_PART_BEFORE_TASK
  delete process.env.MACROBAY_FRESH_PART_AFTER_NEWS
})

describe('工具预算在换段关闭/失败时仍生效（2026-12-25 阻断修复）', () => {
  const pending = [{ callId: 'c1', name: 'mcp__macrobay__get_news', arguments: '{}' }]
  const tool = {
    name: 'get_news',
    description: 'test',
    inputSchema: {},
    call: async () => ({ content: [{ type: 'text' as const, text: 'ok' }] })
  }
  const drive = async (h: ReturnType<typeof harness>): Promise<void> => {
    beginAnalysisToolLedger({ runId: 'run-1', budget: { maxCalls: 3, askBotMax: 2, webMax: 1 } })
    await h.author.invoke(ask('run-1:q1') as never)
    const wrapped = wrapToolWithAnalysisBudget(tool, {
      log: () => undefined,
      pendingCallsOf: (sessionId) => (sessionId === 'session-monkey' ? pending : undefined)
    })
    for (let i = 0; i < 3; i += 1) {
      expect((await wrapped.call({})).isError, `第 ${i + 1} 次应放行`).toBeUndefined()
    }
    const refused = await wrapped.call({})
    expect(refused.structuredContent).toMatchObject({ failureCode: 'tool-budget-total' })
  }

  it('换段关闭（freshPartBeforeRun: false）没有新 sessionId → 绑 runtime.botId，第 4 次仍拒绝', async () => {
    const h = harness({ enabled: false, botId: 'session-monkey' })
    expect(h.startFreshPart).not.toHaveBeenCalled()
    await drive(h)
  })

  it('换段失败（dsh-part-busy）→ 这一单具名失败，不向旧段发问（零 invoke）', async () => {
    const h = harness({
      botId: 'session-monkey',
      start: async () => ({ state: 'not-started' as const, code: 'dsh-part-busy' as const })
    })
    const result = await h.author.invoke(ask('run-1:q1') as never)
    expect(result).toMatchObject({ ok: false, errorCode: 'provider-error' })
    expect(h.invoke).not.toHaveBeenCalled()
  })
})

describe('新闻分析：换 part 的时机', () => {
  it('第一问之前换一次，然后才发问', async () => {
    const h = harness()
    beginAnalysisRun('run-1')

    await h.author.invoke(ask('run-1:q1') as never)

    expect(h.order[0]).toBe('fresh')
    expect(h.order[1]).toBe('call:analysis:run-1:q1:1')
    expect(h.startFreshPart).toHaveBeenCalledTimes(1)
  })

  it('换段成功后第一问显式发到新 sessionId，trace 记下新段 sessionId', async () => {
    const h = harness()
    beginAnalysisRun('run-1')

    const result = await h.author.invoke(ask('run-1:q1') as never)

    expect(h.requests[0]?.sessionId).toBe('session-fresh')
    expect(result.ok && result.trace.sessionId).toBe('session-fresh')
  })

  it('多问链中途的第二问不换（同一 run 只一次）', async () => {
    const h = harness()
    beginAnalysisRun('run-1')
    await h.author.invoke(ask('run-1:q1') as never)
    await h.author.invoke(ask('run-1:q2') as never)

    expect(h.order.filter((step) => step === 'fresh')).toHaveLength(1)
    expect(h.order).toEqual([
      'fresh', 'call:analysis:run-1:q1:1', 'call:analysis:run-1:q2:1'
    ])
  })

  it('单与单之间：上一单 end 后，下一单第一问前再换', async () => {
    const h = harness()
    beginAnalysisRun('run-1')
    await h.author.invoke(ask('run-1:q1') as never)
    endAnalysisRun('run-1')

    beginAnalysisRun('run-2')
    await h.author.invoke(ask('run-2:q1') as never)

    expect(h.order).toEqual([
      'fresh', 'call:analysis:run-1:q1:1',
      'fresh', 'call:analysis:run-2:q1:1'
    ])
    expect(h.startFreshPart).toHaveBeenCalledTimes(2)
  })

  it('同一 bot 另一条任务链还在跑时不抢占它的 part：本单具名失败，不挤进它的段', async () => {
    const h = harness()
    beginAnalysisRun('run-1')
    await h.author.invoke(ask('run-1:q1') as never)

    beginAnalysisRun('run-2')
    const second = await h.author.invoke(ask('run-2:q1') as never)

    expect(second).toMatchObject({ ok: false, errorCode: 'provider-error' })
    expect(h.order).toEqual(['fresh', 'call:analysis:run-1:q1:1'])
    expect(h.startFreshPart).toHaveBeenCalledTimes(1)
  })

  it('没有 begin 的直接调用也按 runId 首问前换一次（自动 claim）', async () => {
    const h = harness()
    await h.author.invoke(ask('run-1:q1') as never)

    expect(h.startFreshPart).toHaveBeenCalledTimes(1)
    expect(h.order).toEqual(['fresh', 'call:analysis:run-1:q1:1'])
  })

  it('文本多轮（invokeText）同样只在链的第一问前换', async () => {
    const h = harness()
    beginAnalysisRun('run-text')
    await h.author.invokeText({ taskId: 'run-text:q1', messages: [], timeoutMs: 1_000 })
    await h.author.invokeText({ taskId: 'run-text:q2', messages: [], timeoutMs: 1_000 })

    expect(h.order.filter((step) => step === 'fresh')).toHaveLength(1)
    expect(h.order[0]).toBe('fresh')
  })

  it('换段失败（忙）→ 具名失败、不向旧段发问、不重试，只记一条日志', async () => {
    const logs: Array<{ event: string; fields: Record<string, unknown> }> = []
    setAnalysisDiagnosticLog((_level, event, fields) => { logs.push({ event, fields: fields ?? {} }) })
    const h = harness({ start: async () => ({ state: 'not-started', code: 'dsh-part-busy', detail: 'busy' }) })
    beginAnalysisRun('run-1')

    const result = await h.author.invoke(ask('run-1:q1') as never)

    expect(result).toMatchObject({ ok: false, errorCode: 'provider-error' })
    expect(h.invoke).not.toHaveBeenCalled()
    expect(h.startFreshPart).toHaveBeenCalledTimes(1)
    expect(logs).toEqual([{
      event: 'MI_DSH_FRESH_PART',
      fields: { runId: 'run-1', botId: 'session-monkey', state: 'not-started', code: 'dsh-part-busy', detail: 'busy' }
    }])
  })

  it('换段抛错 → 这一单具名失败、不向旧段发问、不重试，日志带 fresh-part-threw', async () => {
    const logs: Array<{ event: string; fields: Record<string, unknown> }> = []
    setAnalysisDiagnosticLog((_level, event, fields) => { logs.push({ event, fields: fields ?? {} }) })
    const h = harness({ start: async () => { throw new Error('socket hang up') } })
    beginAnalysisRun('run-1')

    const result = await h.author.invoke(ask('run-1:q1') as never)

    expect(result).toMatchObject({ ok: false, errorCode: 'provider-error' })
    expect(h.invoke).not.toHaveBeenCalled()
    expect(h.startFreshPart).toHaveBeenCalledTimes(1)
    expect(logs[0]).toMatchObject({
      event: 'MI_DSH_FRESH_PART',
      fields: { runId: 'run-1', state: 'not-started', code: 'fresh-part-threw', detail: 'socket hang up' }
    })
  })

  it('平台车道包装自动登记任务边界：任意分析任务不手动 begin 也换段；同任务重试不重复换，下一任务再换', async () => {
    const h = harness()
    const laneRunner = { runInConversationLane: async <T>(_key: string, work: () => Promise<T>): Promise<T> => work() }
    await inAuthorConversationLane(laneRunner, 'run-1', async () => {
      await h.author.invoke(ask('run-1') as never)
      await h.author.invoke(ask('run-1') as never)
    })
    await inAuthorConversationLane(laneRunner, 'run-2', async () => {
      await h.author.invoke(ask('run-2') as never)
    })

    expect(h.startFreshPart).toHaveBeenCalledTimes(2)
    expect(h.order).toEqual([
      'fresh', 'call:analysis:run-1:1', 'call:analysis:run-1:2',
      'fresh', 'call:analysis:run-2:1'
    ])
  })

  it('开关关掉（freshPartBeforeRun: false）→ 一次都不换', async () => {
    const h = harness({ enabled: false })
    beginAnalysisRun('run-1')
    await h.author.invoke(ask('run-1:q1') as never)

    expect(h.startFreshPart).not.toHaveBeenCalled()
  })

  it('资金面 run 的 7 问链：q1 换一次，q2..q7 不换', async () => {
    const h = harness({ botId: 'session-capital' })
    beginAnalysisRun('capital-run-1')
    for (let index = 1; index <= 7; index += 1) {
      await h.author.invoke(ask(`capital-run-1:q${index}`) as never)
    }

    expect(h.startFreshPart).toHaveBeenCalledTimes(1)
    expect(h.order.filter((step) => step === 'fresh')).toHaveLength(1)
    expect(h.order[0]).toBe('fresh')
  })

  it('资金面下一 run 再换：上一 run end 后，新 run 第一问前重新换段', async () => {
    const h = harness({ botId: 'session-capital' })
    beginAnalysisRun('capital-run-1')
    await h.author.invoke(ask('capital-run-1:q1') as never)
    endAnalysisRun('capital-run-1')

    beginAnalysisRun('capital-run-2')
    await h.author.invoke(ask('capital-run-2:q1') as never)

    expect(h.startFreshPart).toHaveBeenCalledTimes(2)
    expect(h.order).toEqual([
      'fresh', 'call:analysis:capital-run-1:q1:1',
      'fresh', 'call:analysis:capital-run-2:q1:1'
    ])
  })

  it('两个 bot 并发：各自的 run 都换自己的 part（不再被单全局 active 挡住）', async () => {
    const capital = harness({ botId: 'session-capital' })
    const fearGreed = harness({ botId: 'session-fear-greed' })
    beginAnalysisRun('capital-run-1')
    beginAnalysisRun('fear-greed-run-1')

    await Promise.all([
      capital.author.invoke(ask('capital-run-1:q1') as never),
      fearGreed.author.invoke(ask('fear-greed-run-1:q1') as never)
    ])

    expect(capital.startFreshPart).toHaveBeenCalledTimes(1)
    expect(fearGreed.startFreshPart).toHaveBeenCalledTimes(1)
    expect(capital.startFreshPart.mock.calls[0]?.[0].botId).toBe('session-capital')
    expect(fearGreed.startFreshPart.mock.calls[0]?.[0].botId).toBe('session-fear-greed')
  })

  it('环境变量全角色回滚：MACROBAY_FRESH_PART_BEFORE_TASK=0 时默认关闭', async () => {
    process.env.MACROBAY_FRESH_PART_BEFORE_TASK = '0'
    const h = harness()
    beginAnalysisRun('run-1')
    await h.author.invoke(ask('run-1:q1') as never)

    expect(h.startFreshPart).not.toHaveBeenCalled()
  })

  it('旧新闻线环境变量也能整体回滚（兼容旧部署）', async () => {
    process.env.MACROBAY_FRESH_PART_AFTER_NEWS = 'off'
    const h = harness()
    beginAnalysisRun('run-1')
    await h.author.invoke(ask('run-1:q1') as never)

    expect(h.startFreshPart).not.toHaveBeenCalled()
  })

  it('非新闻角色（资金面/资金情绪）注册的作者默认带 freshPartBeforeRun；env=0 全角色关闭', async () => {
    const register = () => {
      const order: string[] = []
      const startFreshPart = vi.fn(async (): Promise<StartResult> => {
        order.push('fresh')
        return { state: 'started', sessionId: 'session-fresh' }
      })
      const invoke = vi.fn(async () => {
        order.push('call')
        return {
          outcome: { state: 'completed' as const, runId: 'run-1', text: '{}' },
          runId: 'run-1', replayed: false, mode: 'terminal' as const, fieldNames: []
        }
      })
      configureAnalysisAuthors({
        roleForZodiacKey: (zodiacKey) => zodiacKey === 'capital'
          ? { zodiacKey: 'capital', agentId: 'zodiac-goat' }
          : zodiacKey === 'etf-flows'
            ? { zodiacKey: 'etf-flows', agentId: 'zodiac-goat-flows' }
            : undefined,
        roleForTrigger: (triggerKey) => triggerKey === 'capital.auto'
          ? { zodiacKey: 'capital', agentId: 'zodiac-goat' }
          : triggerKey === 'etf-flows.auto'
            ? { zodiacKey: 'etf-flows', agentId: 'zodiac-goat-flows' }
            : undefined,
        allowedToolsFor: () => undefined,
        buildTaskMessages: () => []
      })
      for (const [zodiacKey, botId] of [['capital', 'session-capital'], ['etf-flows', 'session-etf-flows']] as const) {
        registerAnalysisAuthorForRole({
          zodiacKey,
          timeoutMs: 1_000,
          resolveRuntime: async () => ({ botId, port: { startFreshPart, invoke } as never })
        })
      }
      return { order, startFreshPart, authorOf: (triggerKey: string) => analysisAuthorFor({ triggerKey }) }
    }

    const enabled = register()
    beginAnalysisRun('capital-run-1')
    await enabled.authorOf('capital.auto')!.invoke(ask('capital-run-1:q1') as never)
    endAnalysisRun('capital-run-1')
    beginAnalysisRun('etf-run-1')
    await enabled.authorOf('etf-flows.auto')!.invoke(ask('etf-run-1:q1') as never)
    expect(enabled.startFreshPart).toHaveBeenCalledTimes(2)

    resetAnalysisAuthors()
    configureAnalysisAuthors(undefined)
    resetNewsRunContextForTest()
    process.env.MACROBAY_FRESH_PART_BEFORE_TASK = '0'
    const disabled = register()
    beginAnalysisRun('capital-run-2')
    await disabled.authorOf('capital.auto')!.invoke(ask('capital-run-2:q1') as never)
    expect(disabled.startFreshPart).not.toHaveBeenCalled()
  })
})
