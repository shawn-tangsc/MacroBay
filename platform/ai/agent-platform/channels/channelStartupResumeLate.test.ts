import { describe, expect, it, vi } from 'vitest'

import type { ChannelManagementResult } from './ChannelManagementContracts'
import type { ChannelManagementRepository } from './ChannelManagementRepository'
import {
  CHANNEL_RESUME_LATE_RETRY_DELAYS_MS,
  CHANNEL_RESUME_LATE_RETRY_TICK_MS,
  createChannelLateResume,
  type ChannelLateResumeDeps
} from './channelStartupResumeLate'

/**
 * 2026-12-15 事故的判据：启动恢复 5 次失败后用尽退避，就再也没人试过——而代理其实在 23 秒后回来了。
 *
 * 这里的用例只守三件事：
 * 1. 用尽之后**还会再试**，而且节奏是分钟级而不是「下次启动」；
 * 2. 读者关掉/删掉之后**不再试**（重试不许变成自动驾驶）；
 * 3. 代理从直连变成有代理时**提前**试，不用等下一个退避刻度。
 */

function harness(options: {
  resumable?: () => string[]
  requestEnable?: () => Promise<ChannelManagementResult> | ChannelManagementResult
  proxy?: readonly string[]
} = {}) {
  let clock = Date.parse('2026-12-15T20:09:02.634Z')
  const proxyAnswers = [...(options.proxy ?? [])]
  const preserveResumeIntent = vi.fn(() => true)
  const audit = vi.fn()
  const disable = vi.fn()
  const requestEnable = vi.fn(options.requestEnable ?? (async () => ({ ok: true, code: 'runtime-ready' }) as ChannelManagementResult))
  const deps: ChannelLateResumeDeps = {
    repository: { preserveResumeIntent, audit } as unknown as ChannelManagementRepository,
    now: () => new Date(clock).toISOString(),
    nowMs: () => clock,
    resumableChannelIds: options.resumable ?? (() => ['channel-a']),
    readChannel: () => ({ state: 'ready', type: 'telegram' }),
    // 未声明支持 → 走「启用」那条路（带自检放行），和启动恢复里自检启用过的通道一致。
    canEnableAdapter: () => false,
    restart: vi.fn(async () => ({ ok: true, code: 'restarted' }) as ChannelManagementResult),
    requestEnable,
    disable,
    ...(options.proxy === undefined
      ? {}
      : { describeProxy: async () => proxyAnswers.length > 1 ? proxyAnswers.shift()! : proxyAnswers[0]! })
  }
  const late = createChannelLateResume(deps)
  return {
    late, requestEnable, preserveResumeIntent, audit, disable,
    advance: (ms: number) => { clock += ms }
  }
}

const networkFailure = () => ({ ok: false, code: 'channel-smoke-failed', reason: 'telegram-network-unavailable' }) as ChannelManagementResult

describe('late resume after the startup backoff is spent', () => {
  it('第一次 tick 只排期，不在同一秒再打一遍启动恢复刚打过的那一次', async () => {
    const { late, requestEnable } = harness()

    await late.run()

    expect(requestEnable).not.toHaveBeenCalled()
    expect(late.pendingCount()).toBe(1)
  })

  it('一分钟后再试，而且不是只试一次：失败之后继续按刻度重试，通了就停', async () => {
    let tries = 0
    const { late, requestEnable, advance } = harness({
      requestEnable: async () => {
        tries += 1
        return tries >= 3 ? ({ ok: true, code: 'runtime-ready' } as ChannelManagementResult) : networkFailure()
      }
    })

    await late.run()
    advance(60_000)
    await late.run()
    expect(requestEnable).toHaveBeenCalledTimes(1)
    expect(late.pendingCount()).toBe(1)

    // 第二次刻度还没到：一条请求都不发。
    advance(59_000)
    await late.run()
    expect(requestEnable).toHaveBeenCalledTimes(1)

    advance(1_000)
    await late.run()
    expect(requestEnable).toHaveBeenCalledTimes(2)

    // 第三次（退避已拉到两分钟）终于通了：待办清空，不再打。
    advance(120_000)
    await late.run()
    expect(requestEnable).toHaveBeenCalledTimes(3)
    expect(late.pendingCount()).toBe(0)
  })

  it('读者把通道关掉之后就不再试（重试不是自动驾驶）', async () => {
    let resumable = ['channel-a']
    const { late, requestEnable, advance } = harness({
      resumable: () => resumable,
      requestEnable: async () => networkFailure()
    })

    await late.run()
    advance(60_000)
    await late.run()
    expect(requestEnable).toHaveBeenCalledTimes(1)

    resumable = []
    advance(60_000)
    await late.run()

    expect(requestEnable).toHaveBeenCalledTimes(1)
    expect(late.pendingCount()).toBe(0)
  })

  it('代理从直连变成有代理时提前重试，不用等下一个退避刻度', async () => {
    const { late, requestEnable, advance } = harness({
      proxy: ['DIRECT', 'DIRECT', 'PROXY 127.0.0.1:7888'],
      requestEnable: async () => networkFailure()
    })

    await late.run()
    advance(60_000)
    await late.run()
    expect(requestEnable).toHaveBeenCalledTimes(1)

    // 退避还剩 55 秒，但代理回来了：这一拍就该试。
    advance(5_000)
    await late.run()
    expect(requestEnable).toHaveBeenCalledTimes(2)
  })

  it('同一个原因连续失败不刷审计：只在原因变化时留一行', async () => {
    const { late, audit, advance } = harness({ requestEnable: async () => networkFailure() })

    await late.run()
    for (let tick = 0; tick < 4; tick += 1) {
      advance(60_000)
      await late.run()
    }

    expect(audit).toHaveBeenCalledTimes(1)
  })

  it('排队期间通道已经被别人接通：到点了也不重启它', async () => {
    // 第一拍排期，第二拍快照里还有它、真动手前已经不在待办里（读者手动点起来了）。
    let calls = 0
    const { late, requestEnable, advance } = harness({
      resumable: () => { calls += 1; return calls <= 2 ? ['channel-a'] : [] },
      requestEnable: async () => networkFailure()
    })

    await late.run()
    advance(60_000)
    await late.run()

    expect(requestEnable).not.toHaveBeenCalled()
    expect(late.pendingCount()).toBe(0)
  })

  it('确定性失败（频道已经没了）照旧停用，不无限打', async () => {
    const { late, disable, advance } = harness({
      requestEnable: async () => ({ ok: false, code: 'channel-not-found' }) as ChannelManagementResult
    })

    await late.run()
    advance(60_000)
    await late.run()

    expect(disable).toHaveBeenCalledTimes(1)
    expect(late.pendingCount()).toBe(0)
  })

  it('退避刻度逐级变长、封顶十五分钟，tick 比最小刻度还短', () => {
    const delays = [...CHANNEL_RESUME_LATE_RETRY_DELAYS_MS]
    expect(delays.length).toBeGreaterThan(1)
    expect(delays).toEqual([...delays].sort((a, b) => a - b))
    expect(delays[0]).toBe(60_000)
    expect(Math.max(...delays)).toBe(15 * 60_000)
    expect(CHANNEL_RESUME_LATE_RETRY_TICK_MS).toBeLessThanOrEqual(delays[0]!)
  })
})
