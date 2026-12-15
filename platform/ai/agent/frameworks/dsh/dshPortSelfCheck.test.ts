import { beforeEach, describe, expect, it, vi } from 'vitest'

import { createDshPortSelfCheck, resetDshPortSelfCheckForTests } from './dshPortSelfCheck'
import type { DshInvocationPort, DshInvocationResult } from './dshInvocationPort'

/**
 * 启动自检（用户 2026-12-05 22:0x）：不用他点任何东西，DSH ready 之后自己发一句最小消息，
 * 结果只落一行结构化日志；失败不许影响启动。
 */
const result = (overrides: Partial<DshInvocationResult> = {}): DshInvocationResult => ({
  outcome: { state: 'completed', runId: 'run-1', text: '在' },
  runId: 'run-1', replayed: false, mode: 'queued', fieldNames: ['output', 'runId', 'status'], ...overrides
})

const port = (impl: () => Promise<DshInvocationResult>): DshInvocationPort => ({
  invoke: vi.fn(impl),
  startFreshPart: vi.fn(async () => ({ state: 'started' as const, sessionId: 'session-1' }))
})
/** 用例默认都带解析器：角色键要翻成真实 bot id（bot id 就是会话 id）。 */
const resolveToSession = (roleKey: string): string => `session-${roleKey}`

describe('DSH 端口启动自检', () => {
  // 闸在模块级（真机 onReady 触发两次各建一个实例），用例之间要清掉那份进程级记录。
  beforeEach(() => resetDshPortSelfCheckForTests())

  it('logs ok=true with mode and field names, and only the text length', async () => {
    // 起点 1000、结束时读 1250：日志里的 ms 是两者之差，不是墙钟。
    const times = [1_000, 1_250]
    let reads = 0
    const check = createDshPortSelfCheck({ botLookup: resolveToSession, port: port(async () => result()), now: () => times[Math.min(reads++, times.length - 1)]! })
    const { log, escalateSystemNotice } = await check()
    expect(log).toEqual({
      level: 'info', marker: 'dsh-port-selfcheck', ok: true, mode: 'queued',
      fieldNames: ['output', 'runId', 'status'], runId: 'run-1', waitSeconds: 60, textLength: 1, ms: 250
    })
    // 成功不升级系统通知；日志里也没有正文（只有长度）。
    expect(escalateSystemNotice).toBe(false)
    expect(JSON.stringify(log)).not.toContain('在')
  })

  it('records a failed check with its named code, and escalates only the system-level reasons', async () => {
    // 每条用不同的 bot：闸在模块级，同一个 bot 只会跑一次。
    const failed = (code: 'dsh-model-quota' | 'dsh-run-timeout' | 'dsh-unavailable') => createDshPortSelfCheck({
      botId: `bot-${code}`,
      botLookup: resolveToSession,
      port: port(async () => result({
        outcome: code === 'dsh-unavailable'
          ? { state: 'unavailable', code: 'dsh-unavailable', detail: 'not-running' }
          : code === 'dsh-run-timeout'
            ? { state: 'timeout', runId: 'run-1', code: 'dsh-run-timeout' }
            : { state: 'failed', runId: 'run-1', code: 'dsh-model-quota', retryable: false }
      }))
    })
    const quota = await failed('dsh-model-quota')()
    expect(quota.log).toMatchObject({ marker: 'dsh-port-selfcheck', ok: false, errorCode: 'dsh-model-quota' })
    expect(quota.escalateSystemNotice).toBe(true)
    const unavailable = await failed('dsh-unavailable')()
    expect(unavailable.escalateSystemNotice).toBe(true)
    // 任务级不升级：它只会出现在任务自己的失败行里。
    const timeout = await failed('dsh-run-timeout')()
    expect(timeout.log).toMatchObject({ ok: false, errorCode: 'dsh-run-timeout' })
    expect(timeout.escalateSystemNotice).toBe(false)
  })

  it('runs only once however many times onReady fires', async () => {
    // 真机：onReady 被触发两次，两个端口各发一条 → 前一条 run 被后一条停掉（两次 dsh-run-stopped，相隔 0.6s）。
    const invoke = vi.fn(async () => result({ outcome: { state: 'completed', runId: 'run-1', text: '在' } }))
    const check = createDshPortSelfCheck({ botLookup: resolveToSession, port: { invoke } })
    const [first, second] = await Promise.all([check(), check()])
    await check()
    expect(invoke).toHaveBeenCalledTimes(1)
    expect(second.log).toBe(first.log)
  })

  it('keeps the once gate at module level: two instances still send one message', async () => {
    // onReady 真机触发两次 → 两次各建一个自检实例；闸若挂在实例上就会发两条（真机两条、相隔 0.6 秒）。
    const invoke = vi.fn(async () => result({ outcome: { state: 'completed', runId: 'run-1', text: '在' } }))
    const first = createDshPortSelfCheck({ botLookup: resolveToSession, port: { invoke }, botId: 'zodiac-rat' })
    const second = createDshPortSelfCheck({ botLookup: resolveToSession, port: { invoke }, botId: 'zodiac-rat' })
    await Promise.all([first(), second()])
    expect(invoke).toHaveBeenCalledTimes(1)
  })

  it('resolves a role key to the real bot id instead of posting the role key', async () => {
    // 真机 2026-12-05：`zodiac-rabbit` 不是 bot id（bot id 就是 session id），直接发请求 → 404。
    const invoke = vi.fn(async () => result())
    const check = createDshPortSelfCheck({ port: { invoke }, botId: 'zodiac-rabbit', botLookup: () => 'session-abc' })
    await check()
    expect(invoke).toHaveBeenCalledWith(expect.objectContaining({ botId: 'session-abc' }))
  })

  it('does not post a role key as a bot id when no resolver is given at all', async () => {
    // 没有解析器时也不许拿角色键发请求：那会换来 404，把「我们没传对身份」伪装成「服务端没有」。
    const invoke = vi.fn(async () => result())
    const check = createDshPortSelfCheck({ port: { invoke }, botId: 'zodiac-rabbit' })
    const { log } = await check()
    expect(invoke).not.toHaveBeenCalled()
    expect(log).toMatchObject({ ok: false, errorCode: 'dsh-bot-id-unresolved' })
  })

  it('does not send anything when the bot cannot be resolved, and says so by name', async () => {
    const invoke = vi.fn(async () => result())
    const check = createDshPortSelfCheck({ port: { invoke }, botId: 'zodiac-rabbit', botLookup: () => undefined })
    const { log, failureCode } = await check()
    expect(invoke).not.toHaveBeenCalled()
    expect(log).toMatchObject({ ok: false, errorCode: 'dsh-bot-id-unresolved' })
    expect(failureCode).toBe('dsh-bot-id-unresolved')
  })

  it('asks DSH to wait for the turn instead of only proving the queue accepted it', async () => {
    const invoke = vi.fn(async () => result())
    await createDshPortSelfCheck({ botLookup: resolveToSession, port: { invoke }, waitSeconds: 60 })()
    expect(invoke).toHaveBeenCalledWith(expect.objectContaining({ waitSeconds: 60 }))
  })

  it('never throws: a broken port becomes one warning line, not a startup failure', async () => {
    const check = createDshPortSelfCheck({ botLookup: resolveToSession, port: port(async () => { throw new Error('boom') }) })
    const { log, escalateSystemNotice } = await check()
    expect(log).toMatchObject({ marker: 'dsh-port-selfcheck', ok: false, level: 'warn' })
    expect(log.errorCode).toBeTruthy()
    expect(escalateSystemNotice).toBe(false)
  })
})
