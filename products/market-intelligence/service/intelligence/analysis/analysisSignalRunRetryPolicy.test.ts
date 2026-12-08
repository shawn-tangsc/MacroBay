import { describe, expect, it } from 'vitest'

import { isRetryableRun, signalRunRetryPolicy } from './analysisSignalRunRetryPolicy'

/**
 * 「账本行写了、但那次运行没跑成 → 当天补跑一次」（用户 2026-12-08 真缺陷）。
 *
 * 真实案例：账本行写好后应用重启，运行变成 `analysis-run-interrupted`，之后每 15 分钟的扫描
 * 都因为「已有行」判重复，一整天一条分析都没有。判据只看**库里的运行状态**，重启后要能补。
 */
describe('运行失败补跑判据', () => {
  it('failed 算没跑成（含被中断）；成功、在跑、被取代都不算', () => {
    expect(isRetryableRun({ status: 'failed' })).toBe(true)
    // 还在跑：补跑就是并发，不许。
    expect(isRetryableRun({ status: 'running' })).toBe(false)
    expect(isRetryableRun({ status: 'queued' })).toBe(false)
    // 成功过：永远不补，否则就是「想再跑一次」的口子。
    expect(isRetryableRun({ status: 'succeeded' })).toBe(false)
    // 被读者取消 / 被新的一次取代：那是主动行为，不是没跑成。
    expect(isRetryableRun({ status: 'cancelled' })).toBe(false)
    expect(isRetryableRun({ status: 'superseded' })).toBe(false)
    // 读不到运行行：不猜，按「不补」。
    expect(isRetryableRun(undefined)).toBe(false)
  })

  it('每个数据日最多补一次，键是基底键加 :retry1', () => {
    expect(signalRunRetryPolicy.retryKeySuffix).toBe(':retry1')
    expect(signalRunRetryPolicy.maximumRetriesPerDay).toBe(1)
    expect(signalRunRetryPolicy.retryableRunStatuses).toEqual(['failed'])
  })
})
