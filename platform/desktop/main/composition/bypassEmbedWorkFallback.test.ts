import { describe, expect, it, vi } from 'vitest'

import { startWorkResultFallback, WORK_RESULT_FALLBACK_ENV } from './bypassEmbedWorkFallback'

/**
 * 判据（2026-12-10 真机）：兜底链关着的时候**也要留一行**。
 *
 * 那两单（#W18/#W19）在房间里完成、结果没回到交办人，日志里一行都没有——
 * 分不清是「补投坏了」还是「一开始就关着」，只能猜。关着是预期形态，但预期形态不能静默。
 */
describe('派活结果兜底：关着也要有证据', () => {
  it('没打开 → 启动时记一次 host-fallback-disabled，并返回空卸载函数（不做任何轮询）', () => {
    const log = vi.fn()
    const stop = startWorkResultFallback({ userDataPath: '/tmp/never-opened', log, env: {} })
    expect(log).toHaveBeenCalledTimes(1)
    expect(log).toHaveBeenCalledWith('host-fallback-disabled', { reason: 'env-off', env: WORK_RESULT_FALLBACK_ENV })
    // 关着就该什么都不做：卸载函数直接可调，不建定时器。
    expect(() => { stop() }).not.toThrow()
  })

  it('显式关掉（off）与没写是同一档：都记 reason=env-off，不假装打开过', () => {
    const log = vi.fn()
    startWorkResultFallback({ userDataPath: '/tmp/never-opened', log, env: { [WORK_RESULT_FALLBACK_ENV]: 'off' } })
    expect(log).toHaveBeenCalledWith('host-fallback-disabled', { reason: 'env-off', env: WORK_RESULT_FALLBACK_ENV })
  })
})
