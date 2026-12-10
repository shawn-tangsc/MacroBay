import { describe, expect, it, vi } from 'vitest'

import { mapDshInvocationToAskBot } from './bypassEmbedAskBotInvoke'

const base = { runId: 'run-1', mode: 'queued' as const, fieldNames: [], replayed: false }

describe('DSH 终态 → ask_bot 四档', () => {
  it('completed 有正文 → ok + 正文（去掉首尾空白）', () => {
    expect(mapDshInvocationToAskBot({
      ...base, outcome: { state: 'completed', runId: 'r', text: '  正文  ' }
    } as never)).toEqual({ ok: true, text: '正文' })
  })

  it('completed 但正文空 → empty-answer（不是成功）', () => {
    expect(mapDshInvocationToAskBot({
      ...base, outcome: { state: 'completed', runId: 'r', text: '   ' }
    } as never)).toEqual({ ok: false, code: 'empty-answer' })
  })

  it('timeout 状态 → timeout', () => {
    expect(mapDshInvocationToAskBot({
      ...base, outcome: { state: 'timeout', runId: 'r', code: 'dsh-run-timeout' }
    } as never)).toEqual({ ok: false, code: 'timeout' })
  })

  it('failed 码各自落到该落的档', () => {
    const cases: Array<[string, string]> = [
      ['dsh-empty-output', 'empty-answer'],
      ['dsh-run-stopped', 'aborted'],
      ['dsh-send-timeout', 'timeout'],
      ['dsh-read-timeout', 'timeout'],
      ['dsh-not-ready', 'timeout'],
      ['dsh-run-not-started', 'timeout'],
      ['dsh-run-failed', 'invoke-failed'],
      ['dsh-model-quota', 'invoke-failed']
    ]
    for (const [code, expected] of cases) {
      expect(mapDshInvocationToAskBot({ ...base, outcome: { state: 'failed', runId: 'r', code } } as never))
        .toEqual({ ok: false, code: expected })
    }
  })

  it('还在跑（running）绝不当成功：按超时交回，读者不会拿到一句空话', () => {
    expect(mapDshInvocationToAskBot({ ...base, outcome: { state: 'running', runId: 'r' } } as never))
      .toEqual({ ok: false, code: 'timeout' })
  })

  it('映射是纯函数：同一个结果两次调用结果一致（没有隐藏状态）', () => {
    const fn = vi.fn(mapDshInvocationToAskBot)
    const input = { ...base, outcome: { state: 'completed', runId: 'r', text: 'x' } } as never
    expect(fn(input)).toEqual(fn(input))
  })
})
