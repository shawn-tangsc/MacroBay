import { describe, expect, it, vi } from 'vitest'

import { createDshAnalysisInvocation } from './analysisDshInvocation'

/**
 * **不主动开新 part**（用户 2026-12-05 的结论，2026-12-08 复查后推翻 12-07 的「每次分析开新段」）。
 *
 * 12-07 那版在每次调用前先 `startFreshPart`，理由是「旧正文会串口气」。代价是：
 * DSH 里 `new-part` 只是**溢出恢复**（`recoverOverflowPart` 没溢出就直接抛），主动调它会在
 * 没溢出时失败——日志里 `dsh-fresh-part {"state":"not-started","code":"dsh-new-part-failed"}`，
 * 然后第一问白等到超时，失败明细从 21:5x 起每 15 分钟一条「模型调用超时」。
 *
 * 所以判据反过来：**一次分析都不许调 `startFreshPart`**，也不能自己指定 `sessionId`。
 */
function harness() {
  const sends: { botId: string; sessionId?: string; idempotencyKey: string }[] = []
  const port = {
    startFreshPart: vi.fn(async () => ({ state: 'started' as const, sessionId: 'must-not-be-used' })),
    invoke: vi.fn(async (input: { botId: string; sessionId?: string; idempotencyKey: string }) => {
      sends.push({ botId: input.botId, ...(input.sessionId === undefined ? {} : { sessionId: input.sessionId }), idempotencyKey: input.idempotencyKey })
      return {
        outcome: { state: 'completed' as const, runId: 'run', text: '{}' },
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

describe('分析不主动开新 part', () => {
  it('never calls startFreshPart, and lets the bot use its current part', async () => {
    const { author, port, sends } = harness()
    await author.invoke({ taskId: 'mi-ar-a', messages: [], timeoutMs: 1_000 } as never)
    await (author as unknown as { invokeText: (input: unknown) => Promise<unknown> }).invokeText({ taskId: 'mi-ar-a', messages: [], timeoutMs: 1_000 })

    expect(port.startFreshPart).not.toHaveBeenCalled()
    // 不指定 sessionId：落在 bot 当前那一段上，由 DSH 自己在溢出时切段。
    expect(sends.every(send => send.sessionId === undefined)).toBe(true)
  })

  it('keeps the same task’s turns on the same part (no session juggling between rounds)', async () => {
    const { author, sends } = harness()
    await author.invoke({ taskId: 'mi-ar-b', messages: [], timeoutMs: 1_000 } as never)
    await author.invoke({ taskId: 'mi-ar-b', messages: [], timeoutMs: 1_000 } as never)
    expect(sends).toHaveLength(2)
    expect(sends[0]!.sessionId).toBeUndefined()
    expect(sends[1]!.sessionId).toBeUndefined()
  })
})
