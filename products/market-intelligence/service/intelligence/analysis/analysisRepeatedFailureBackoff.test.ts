import { describe, expect, it } from 'vitest'

import { REPEATED_FAILURE_BACKOFF_REASON, repeatedFailureBackoffOf } from './analysisRepeatedFailureBackoff'
import { productText } from '../../../desktop/shared/i18n/productText'

/**
 * 同一条规则连续失败 → 停下（用户 2026-12-08：「不许这样刷」）。
 *
 * 现场：`signal.market-state.range-break-nasdaq` 21:5x 起每 15 分钟失败一次，连续 8 条，
 * 失败明细成了一整屏「模型调用超时」。
 */
const run = (triggerKey: string, status: string, queuedAt: string) => ({ triggerKey, status, queuedAt } as never)

describe('连续失败退避', () => {
  it('stops after three consecutive failures of the same trigger key', () => {
    const runs = [
      run('signal.market-state.range-break-nasdaq', 'failed', '2026-12-07T16:14:00.000Z'),
      run('signal.market-state.range-break-nasdaq', 'failed', '2026-12-07T15:59:00.000Z'),
      run('signal.market-state.range-break-nasdaq', 'failed', '2026-12-07T15:44:00.000Z')
    ]
    expect(repeatedFailureBackoffOf(runs, 'signal.market-state.range-break-nasdaq')).toBe(true)
  })

  it('stays off when any of the last three succeeded, or the run count is short', () => {
    const withSuccess = [
      run('signal.x.rule', 'failed', '2026-12-07T16:14:00.000Z'),
      run('signal.x.rule', 'succeeded', '2026-12-07T15:59:00.000Z'),
      run('signal.x.rule', 'failed', '2026-12-07T15:44:00.000Z')
    ]
    expect(repeatedFailureBackoffOf(withSuccess, 'signal.x.rule')).toBe(false)
    expect(repeatedFailureBackoffOf(withSuccess.slice(0, 2), 'signal.x.rule')).toBe(false)
    // 别的触发键的失败不算在同一条头上。
    const otherKey = [run('signal.y.rule', 'failed', '2026-12-07T16:14:00.000Z')]
    expect(repeatedFailureBackoffOf(otherKey, 'signal.x.rule')).toBe(false)
  })

  /** 账本上的原因码要有读者句子（裸码不上屏）。 */
  it('has a reader sentence for the backoff reason, in both languages', () => {
    for (const language of ['zh-CN', 'en-US'] as const) {
      const reasons = productText[language].pages.intelligence.portal.analysisTimeline.triggerStatus.reasons as Record<string, string>
      expect(reasons[REPEATED_FAILURE_BACKOFF_REASON], `${language} 缺少这句话`).toBeTruthy()
    }
  })
})
