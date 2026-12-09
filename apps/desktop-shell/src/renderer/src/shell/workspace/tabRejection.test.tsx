// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest'

import type { WorkspaceTabCommandResult } from '@platform/workspace/contracts'

import { platformText } from '../../i18n/platformText'
import { executeWithStaleRetry, logRejection, rejectionNotice } from './tabRejection'

/**
 * Owner: apps/desktop-shell renderer / workspace 命令被拒的诊断与文案（2026-12-13）。
 *
 * 用户看到的是「操作被拒绝，工作区布局未改变」——八种不同的拒绝共用这一句，读者不知道是谁没做、
 * 为什么、再点一次有没有用，我们事后也查不出是哪条。这里钉两件事：
 * - **一码一句**（每个码都有自己的句子，绝不折叠）；
 * - `stale-revision`（良性那一种）自动**重试一次**，仍被拒才提示，且**不循环**。
 */

const labels = platformText['en-US' as const].workspace

describe('命令被拒：一码一句', () => {
  it('gives every code its own sentence — none falls back to the generic one', () => {
    const codes = ['stale-revision', 'not-owner', 'invalid-request', 'registration-missing', 'limit-reached',
      'transfer-in-progress', 'main-window-closing', 'unsupported'] as const
    const sentences = codes.map((code) => rejectionNotice(code, labels))
    // 八个码八句不同的话；任何两句相同就说明又折叠了。
    expect(new Set(sentences).size).toBe(codes.length)
    for (const sentence of sentences) expect(sentence).not.toBe(labels.tabCommandRejected)
  })
})

describe('stale-revision 自动重试一次', () => {
  const snapshot = {} as never
  const rejected = (code: NonNullable<WorkspaceTabCommandResult['errorCode']>): WorkspaceTabCommandResult =>
    ({ status: 'rejected', errorCode: code, snapshot })
  const applied: WorkspaceTabCommandResult = { status: 'applied', snapshot }

  it('retries exactly once on stale-revision and reports that it retried', async () => {
    const calls: number[] = []
    const send = async (): Promise<WorkspaceTabCommandResult> => {
      calls.push(1)
      return calls.length === 1 ? rejected('stale-revision') : applied
    }

    const outcome = await executeWithStaleRetry(send)

    expect(calls).toHaveLength(2)
    expect(outcome.retried).toBe(true)
    expect(outcome.result.status).toBe('applied')
  })

  it('stops after one retry instead of looping', async () => {
    const calls: string[] = []
    const send = async (): Promise<WorkspaceTabCommandResult> => {
      calls.push('send')
      return rejected('stale-revision')
    }

    const outcome = await executeWithStaleRetry(send)

    expect(calls).toHaveLength(2)
    expect(outcome.retried).toBe(true)
    expect(outcome.result.status).toBe('rejected')
  })

  it('does not retry a code that a retry cannot fix', async () => {
    for (const code of ['not-owner', 'invalid-request', 'registration-missing', 'limit-reached',
      'transfer-in-progress', 'main-window-closing', 'unsupported'] as const) {
      const calls: number[] = []
      const outcome = await executeWithStaleRetry(async () => {
        calls.push(1)
        return rejected(code)
      })
      expect(calls, code + ' 不该重试').toHaveLength(1)
      expect(outcome.retried).toBe(false)
    }
  })

  it('never retries a command that applied', async () => {
    const calls: number[] = []
    const outcome = await executeWithStaleRetry(async () => {
      calls.push(1)
      return applied
    })
    expect(calls).toHaveLength(1)
    expect(outcome.retried).toBe(false)
  })
})

describe('拒绝留痕', () => {
  it('logs the command, code, revision and whether it retried — without user data', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    logRejection({ command: 'detachTab', code: 'not-owner', revision: 17, retried: false })
    const payload = warn.mock.calls[0]?.[1] as Record<string, unknown>
    expect(payload).toEqual({ command: 'detachTab', code: 'not-owner', target: null, revision: 17, retried: false })
    warn.mockRestore()
  })
})
