import { describe, expect, it, vi } from 'vitest'

import { startWorkResultFallback, WORK_RESULT_FALLBACK_ENV } from './bypassEmbedWorkFallback'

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
