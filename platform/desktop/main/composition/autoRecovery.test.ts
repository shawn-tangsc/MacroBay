import { describe, expect, it } from 'vitest'

import { autoRecoveryActionOf, recoverFromContextError } from './autoRecovery'

describe('自动换段判断表（2026-12-12 用户定）', () => {
  it('① 序列化错 → 换段', () => {
    expect(autoRecoveryActionOf({ errorText: 'Failed to parse the request body as JSON: unexpected end of hex escape' })).toBe('renew-context')
  })

  it('② 上下文超限 → 换段', () => {
    expect(autoRecoveryActionOf({ errorText: '400 context_length_exceeded' })).toBe('renew-context')
    expect(autoRecoveryActionOf({ errorText: 'too many tokens in request' })).toBe('renew-context')
  })

  it('③ 连续两次同码失败 → 换段', () => {
    expect(autoRecoveryActionOf({ errorText: 'some provider error', consecutiveSameCodeFailures: 2 })).toBe('renew-context')
  })

  it('④ content_filter → 不换段，换模型', () => {
    expect(autoRecoveryActionOf({ errorText: 'code: content_filter (INPUT_CONTENT_BLOCKED)' })).toBe('switch-model')
  })

  it('⑤ 超时/网络错误 → 只重试，不换段', () => {
    expect(autoRecoveryActionOf({ errorText: 'request timeout' })).toBe('retry-only')
    expect(autoRecoveryActionOf({ errorText: 'network ECONNRESET' })).toBe('retry-only')
  })

  it('ds-bot 明确 overflow/block → 换段', () => {
    expect(autoRecoveryActionOf({ errorText: 'session overflow' })).toBe('renew-context')
  })
})

describe('急救：换段后把失败那条原样重发（只一次）', () => {
  it('① 第一次 400 序列化错 → 换段 → 原样重发成功；记 auto-recovered', async () => {
    const logs: string[] = []
    let calls = 0
    const outcome = await recoverFromContextError<{ error?: string; text?: string }>({
      errorTextOf: (result) => result.error,
      resend: async () => { calls += 1; return calls === 1 ? { error: 'Failed to parse the request body as JSON' } : { text: '结果' } },
      renew: async () => true,
      log: (event) => { logs.push(event) }
    })
    expect(calls).toBe(2)
    expect(outcome.status).toBe('ok')
    expect(outcome).toMatchObject({ recovered: true, result: { text: '结果' } })
    expect(logs).toContain('auto-recovered')
  })

  it('重发失败 → 换段后只重发一次、不再循环，错误如实报出', async () => {
    let calls = 0
    const outcome = await recoverFromContextError<{ error?: string }>({
      errorTextOf: (result) => result.error,
      resend: async () => { calls += 1; return calls === 1 ? { error: 'Failed to parse the request body as JSON' } : { error: 'still bad' } },
      renew: async () => true
    })
    expect(calls).toBe(2)
    expect(outcome.status).toBe('failed')
  })

  it('③ content_filter → 不换段、不重发，记 switch-model-needed', async () => {
    const logs: string[] = []
    let renewed = false
    const outcome = await recoverFromContextError<{ error?: string }>({
      errorTextOf: (result) => result.error,
      resend: async () => ({ error: 'content_filter INPUT_CONTENT_BLOCKED' }),
      renew: async () => { renewed = true; return true },
      log: (event) => { logs.push(event) }
    })
    expect(outcome.status).toBe('switch-model')
    expect(renewed).toBe(false)
    expect(logs).toContain('switch-model-needed')
  })
})
