import { describe, expect, it } from 'vitest'

import { completeAnalysisCall, completeSessionPlanCall } from './analysisIoCallCompletion'

/**
 * 「这次调用留不留正文」的唯一判定（用户 2026-12-13）。
 *
 * 守四件事：
 * 1. 初次调用成功 → 不留正文（`retainBodies: false`），但行照写、状态照给；
 * 2. 修复 / 传输重试的成功 → **不留白的正文照样留**：事后要查的正是「第一次为什么被丢掉」；
 * 3. 失败 → 一律留（并把调用层的码写进 `failureDetailCode`）；
 * 4. 计划那一轮：合并成功不留，拒收与缺口留。
 */
describe('completeAnalysisCall：成功才可能不留正文', () => {
  it('初次调用成功：标记不留正文，同时把答复交出去（行与状态照写）', () => {
    const calls: unknown[] = []
    completeAnalysisCall(input => calls.push(input), { id: 'io-1', ok: true, callKind: 'initial', output: { a: 1 } })
    expect(calls).toEqual([{ id: 'io-1', outputStatus: 'answered', output: { a: 1 }, retainBodies: false }])
  })

  it('修复与传输重试成功：正文留着（不标记丢弃）', () => {
    const calls: Array<Record<string, unknown>> = []
    completeAnalysisCall(input => calls.push(input as Record<string, unknown>), { id: 'io-2', ok: true, callKind: 'repair', output: 'rewritten' })
    completeAnalysisCall(input => calls.push(input as Record<string, unknown>), { id: 'io-3', ok: true, callKind: 'transport-retry', output: 'second try' })
    expect(calls).toEqual([
      { id: 'io-2', outputStatus: 'answered', output: 'rewritten' },
      { id: 'io-3', outputStatus: 'answered', output: 'second try' }
    ])
  })

  it('失败：码写进 failureDetailCode，从不标记丢正文', () => {
    const calls: Array<Record<string, unknown>> = []
    const complete = (input: unknown) => calls.push(input as Record<string, unknown>)
    completeAnalysisCall(complete, { id: 'io-4', ok: false, errorCode: 'timeout', callKind: 'initial' })
    completeAnalysisCall(complete, { id: 'io-5', ok: false, errorCode: 'invalid-json', callKind: 'repair' })
    completeAnalysisCall(complete, { id: 'io-6', ok: false, errorCode: 'cancelled', callKind: 'initial' })
    completeAnalysisCall(complete, { id: 'io-7', ok: false, errorCode: 'provider-500', callKind: 'transport-retry' })
    expect(calls).toEqual([
      { id: 'io-4', outputStatus: 'transport-error', failureDetailCode: 'timeout' },
      { id: 'io-5', outputStatus: 'invalid-json', failureDetailCode: 'invalid-json' },
      { id: 'io-6', outputStatus: 'cancelled', failureDetailCode: 'cancelled' },
      { id: 'io-7', outputStatus: 'transport-error', failureDetailCode: 'provider-500' }
    ])
  })

  it('没有记录口时什么都不做（不抛）', () => {
    expect(() => completeAnalysisCall(undefined, { id: 'io-8', ok: true, callKind: 'initial' })).not.toThrow()
    expect(() => completeSessionPlanCall(undefined, { id: 'io-9', kind: 'merged' })).not.toThrow()
  })

  it('计划那一轮：合并成功不留正文，拒收与缺口的正文留着', () => {
    const calls: Array<Record<string, unknown>> = []
    const complete = (input: unknown) => calls.push(input as Record<string, unknown>)
    completeSessionPlanCall(complete, { id: 'io-p1', kind: 'merged' })
    completeSessionPlanCall(complete, { id: 'io-p2', kind: 'rejected' })
    completeSessionPlanCall(complete, { id: 'io-p3', kind: 'gap' })
    expect(calls).toEqual([
      { id: 'io-p1', outputStatus: 'answered', retainBodies: false },
      { id: 'io-p2', outputStatus: 'invalid-json' },
      { id: 'io-p3', outputStatus: 'transport-error' }
    ])
  })
})
