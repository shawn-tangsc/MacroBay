import { describe, expect, it, vi } from 'vitest'

import { pushAfterFound } from './marketCalendarWebBackfillPush'

/**
 * **补值不做任何推送**（用户 2026-12-15：「补值最多补往前一个月，而且不做任何推送」）。
 *
 * 口径是「停用调用、保留登记」：`market-intelligence.calendar.value-filled` 仍留在批准表 /
 * 事件键表 / manifest 里（批准表只有签署人能改，不替签署人删行），但这条路**一次都不提交**——
 * 不花那次价值判断的模型调用、不进手机、不进通知中心。补到值只在殿行与日历详情里可见。
 *
 * 判据：一次 found 之后 `judgeValueFilled` 0 次、`submitNotification` 0 次。
 * 红证：把开关关掉（`disabled: false`）→ 两条 spies 各被调一次 → 本用例红。
 */
const found = {
  row: { valueKey: 'US|US.CPI.NSA.YOY|2026-11', measure: 'actual', releaseAt: '2026-12-11T13:30:00.000Z' },
  identity: { metric: 'US.CPI.NSA.YOY', period: '2026-11' },
  value: '3.7%',
  sourceUrl: 'https://www.bls.gov/cpi.htm',
  attemptedAt: '2026-12-11T13:40:00.000Z',
  nowMs: Date.parse('2026-12-11T13:40:00.000Z')
} as never

describe('补到值也不推手机', () => {
  it('一次 found：判断调用 0 次、提交 0 次', async () => {
    const judgeValueFilled = vi.fn(async () => ({ decision: 'push' as const, reason: '刚补到' }))
    const submitNotification = vi.fn(async () => ({ kind: 'accepted' }))
    const outcome = await pushAfterFound({ judgeValueFilled, submitNotification } as never, found)

    expect(judgeValueFilled, '补值不再花那次判断模型调用').not.toHaveBeenCalled()
    expect(submitNotification, '补值不进手机、不进通知中心').not.toHaveBeenCalled()
    expect(outcome.state).toBe('skip')
    // 结果里要说清为什么没推（诊断可用，不给读者看）。
    expect(outcome.reason).toContain('不推送')
  })
})
