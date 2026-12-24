import { describe, expect, it, vi } from 'vitest'

const fallbackMocks = vi.hoisted(() => ({
  posts: [] as Array<{ endpoint: string; payload: Record<string, unknown> }>,
  failFresh: false
}))

vi.mock('@platform/ai/agent/frameworks/dsh/dshDsBotPost', () => ({
  createDshBotPost: async () => ({
    ok: true as const,
    post: async (endpoint: string, payload: Record<string, unknown>) => {
      fallbackMocks.posts.push({ endpoint, payload })
      if (endpoint === 'new-part') {
        if (fallbackMocks.failFresh) return null
        return new Response(JSON.stringify({ ok: true, value: { sessionId: 'session-chief-new' } }), { status: 200 })
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 })
    }
  })
}))
vi.mock('@platform/ai/agent/frameworks/dsh/dshProcessAccess', () => ({
  dshProcessAccess: () => ({ dshHome: '/tmp/fake-dsh-home' }),
  ensureDshReady: async () => 'http://127.0.0.1:1/?token=x'
}))
vi.mock('@platform/ai/agent/frameworks/dsh/dshDsBotRosterInputs', () => ({
  readBotsForRoster: () => [{ id: 'session-chief', name: '小道童一卦' }]
}))
vi.mock('../../../network/platformFetch', () => ({ getPlatformFetch: () => fetch }))

import { resolveWorkFallbackInjection, startWorkResultFallback, WORK_RESULT_FALLBACK_ENV } from './dshWorkFallback'

/**
 * 判据（2026-12-10 真机）：兜底默认打开；关着的时候**也要留一行**。
 *
 * 先是有两单（#W18/#W19）在房间里完成、结果没回到交办人，日志里一行都没有；
 * 后来 #W21（戌狗，23:16）同样没回来——因为开关默认 off，兜底从头到尾没跑过一次。
 * 所以默认改成 on：漏配必须落到能自证的那一侧。
 */
describe('派活结果兜底：默认打开', () => {
  it('没写开关 → 当打开处理，不记 disabled 行，卸载函数可以直接调', () => {
    const log = vi.fn()
    const stop = startWorkResultFallback({ userDataPath: '/tmp/never-opened', log, env: {}, intervalMs: 60_000 })
    expect(log).not.toHaveBeenCalledWith('host-fallback-disabled', expect.anything())
    expect(() => { stop() }).not.toThrow()
  })

  it('显式关掉（off）→ 启动时记一次 host-fallback-disabled，并返回空卸载函数（不做任何轮询）', () => {
    const log = vi.fn()
    const stop = startWorkResultFallback({
      userDataPath: '/tmp/never-opened',
      log,
      env: { [WORK_RESULT_FALLBACK_ENV]: 'off' }
    })
    expect(log).toHaveBeenCalledTimes(1)
    expect(log).toHaveBeenCalledWith('host-fallback-disabled', { reason: 'env-off', env: WORK_RESULT_FALLBACK_ENV })
    // 关着就该什么都不做：卸载函数直接可调，不建定时器。
    expect(() => { stop() }).not.toThrow()
  })

  it('on / 0 / 空串：只有 0 关，其余都按打开', () => {
    const offLog = vi.fn()
    startWorkResultFallback({ userDataPath: '/tmp/never-opened', log: offLog, env: { [WORK_RESULT_FALLBACK_ENV]: '0' } })
    expect(offLog).toHaveBeenCalledWith('host-fallback-disabled', { reason: 'env-off', env: WORK_RESULT_FALLBACK_ENV })

    for (const value of ['on', '']) {
      const log = vi.fn()
      const stop = startWorkResultFallback({
        userDataPath: '/tmp/never-opened',
        log,
        env: { [WORK_RESULT_FALLBACK_ENV]: value },
        intervalMs: 60_000
      })
      expect(log).not.toHaveBeenCalledWith('host-fallback-disabled', expect.anything())
      stop()
    }
  })
})

describe('兜底补投：交办人小道童（chief）按固定角色不换段（用户 2026-12-25）', () => {
  const candidate = {
    workId: 'W1',
    callId: 'c1',
    callerBotId: 'session-chief',
    calleeBotId: 'session-dog',
    parentSessionId: null,
    text: '结果正文',
    reason: 'archived-live-parent' as const
  }

  it('不发 new-part，补投直接发进交办人原会话（保留连续上下文）', async () => {
    fallbackMocks.posts.length = 0
    fallbackMocks.failFresh = false
    const log = vi.fn()
    const injection = await resolveWorkFallbackInjection(candidate, log)
    expect(injection?.sessionId).toBe('session-chief')
    expect(fallbackMocks.posts).toEqual([])
    expect(log).toHaveBeenCalledWith('MI_DSH_FRESH_PART', expect.objectContaining({
      state: 'skipped', code: 'context-preserving-role'
    }))

    await expect(injection!.send('结果正文', 'key-1')).resolves.toEqual({ ok: true })
    expect(fallbackMocks.posts.map((call) => call.endpoint)).toEqual(['send'])
    expect(fallbackMocks.posts[0]?.payload).toMatchObject({ sessionId: 'session-chief' })
  })
})
