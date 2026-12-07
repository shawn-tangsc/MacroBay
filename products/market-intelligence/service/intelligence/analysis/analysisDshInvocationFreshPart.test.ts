import { describe, expect, it, vi } from 'vitest'

import { createDshAnalysisInvocation } from './analysisDshInvocation'

/**
 * 每次分析都在**新的一段会话**上跑（Chief 2026-12-07 定）。
 *
 * 为什么：子鼠那个 bot 的会话里留着旧问法跑出来的正文，模型会照着旧口气写——配置里已经禁掉
 * 「这一拍」，2026-12-07 真机正文仍然写「这一拍只有加密这两条线有读数」；同一份会话被不同模块
 * 共用还会互相串口气（寅虎的话跑到子鼠里）。
 *
 * 判据是**相邻两次分析不落在同一个 part 上**，以及同一次分析的多轮不换 part（换了就丢上下文）。
 */
function harness() {
  const parts = ['part-1', 'part-2', 'part-3']
  let nextPart = 0
  const sends: { botId: string; sessionId?: string; idempotencyKey: string }[] = []
  const port = {
    startFreshPart: vi.fn(async ({ botId }: { botId: string }) => {
      const sessionId = parts[nextPart++] ?? `part-${nextPart}`
      return { state: 'started' as const, sessionId: `${botId}:${sessionId}` }
    }),
    invoke: vi.fn(async (input: { botId: string; sessionId?: string; idempotencyKey: string }) => {
      sends.push({ botId: input.botId, ...(input.sessionId === undefined ? {} : { sessionId: input.sessionId }), idempotencyKey: input.idempotencyKey })
      return {
        outcome: { state: 'completed' as const, runId: 'run', text: 'ok' },
        runId: 'run', replayed: false, mode: 'terminal' as const, fieldNames: []
      }
    })
  }
  const author = createDshAnalysisInvocation({
    resolveRuntime: async () => ({ botId: 'zodiac-rat', port: port as never }),
    timeoutMs: 1_000,
    now: () => 1
  })
  return { author, port, sends }
}

describe('每次分析开新的一段会话', () => {
  it('puts two adjacent analyses on different parts', async () => {
    const { author, port, sends } = harness()
    await author.invoke({ taskId: 'mi-ar-a', messages: [], timeoutMs: 1_000 } as never)
    await author.invoke({ taskId: 'mi-ar-b', messages: [], timeoutMs: 1_000 } as never)

    expect(port.startFreshPart).toHaveBeenCalledTimes(2)
    // 相邻两次分析落在不同 part：同一 part 就意味着旧正文又进了这一次的上下文。
    expect(sends[0]!.sessionId).toBe('zodiac-rat:part-1')
    expect(sends[1]!.sessionId).toBe('zodiac-rat:part-2')
    expect(sends[0]!.sessionId).not.toBe(sends[1]!.sessionId)
  })

  it('keeps one run’s turns on one part, so the repair round keeps its context', async () => {
    const { author, port, sends } = harness()
    await author.invoke({ taskId: 'mi-ar-a', messages: [], timeoutMs: 1_000 } as never)
    await author.invoke({ taskId: 'mi-ar-a', messages: [], timeoutMs: 1_000 } as never)

    // 同一次运行只开一次；修复轮必须落在同一段上，否则模型看不到自己上一轮写了什么。
    expect(port.startFreshPart).toHaveBeenCalledTimes(1)
    expect(sends.map(send => send.sessionId)).toEqual(['zodiac-rat:part-1', 'zodiac-rat:part-1'])
    // 幂等键仍按轮次走（重试同一轮才命中同一个 key）。
    expect(sends.map(send => send.idempotencyKey)).toEqual(['analysis:mi-ar-a:1', 'analysis:mi-ar-a:2'])
  })

  it('falls back to the bot’s foreground part when the platform cannot open a new one', async () => {
    // 旧平台没有这个口（或它失败）：这一跑不许因此判死，但也不能把 undefined 当 sessionId 发出去。
    const sends: { sessionId?: string }[] = []
    const author = createDshAnalysisInvocation({
      resolveRuntime: async () => ({
        botId: 'zodiac-rat',
        port: {
          startFreshPart: async () => ({ state: 'not-started' as const, code: 'dsh-new-part-unsupported' as const }),
          invoke: async (input: { sessionId?: string }) => {
            sends.push({ ...(input.sessionId === undefined ? {} : { sessionId: input.sessionId }) })
            return { outcome: { state: 'completed' as const, runId: 'run', text: '{"ok":1}' }, runId: 'run', replayed: false, mode: 'terminal' as const, fieldNames: [] }
          }
        } as never
      }),
      timeoutMs: 1_000,
      now: () => 1
    })
    const result = await author.invoke({ taskId: 'mi-ar-c', messages: [], timeoutMs: 1_000, parse: (value: unknown) => value } as never)
    expect(result.ok).toBe(true)
    expect(sends[0]!.sessionId).toBeUndefined()
  })
})
