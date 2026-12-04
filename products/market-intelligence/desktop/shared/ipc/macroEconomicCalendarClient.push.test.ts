import { describe, expect, it } from 'vitest'

import { sanitizePushUpcoming } from './calendarPushUpcomingReadback'

/**
 * 手动播报回执的**形状校验**（用户 2026-12-04）：读回来的值先校验形状，
 * 非法或错误信封一律当失败，不许当真值往下走。
 */
describe('手动播报回执形状', () => {
  it('sent：只收非空字符串通道名', () => {
    expect(sanitizePushUpcoming({ state: 'sent', channels: ['手机 A', '', 3] }))
      .toEqual({ state: 'sent', channels: ['手机 A'] })
  })

  it('empty 原样', () => {
    expect(sanitizePushUpcoming({ state: 'empty' })).toEqual({ state: 'empty' })
  })

  it('错误信封 / 缺 state / 非对象 → 一律 failed（不猜成已发成功）', () => {
    expect(sanitizePushUpcoming({ ok: false, error: { code: 'platform-unavailable' } }))
      .toEqual({ state: 'failed' })
    expect(sanitizePushUpcoming(undefined)).toEqual({ state: 'failed' })
    expect(sanitizePushUpcoming('boom')).toEqual({ state: 'failed' })
  })

  it('failed 带具名原因码', () => {
    expect(sanitizePushUpcoming({ state: 'failed', reasonCode: 'daily-limit-reached' }))
      .toEqual({ state: 'failed', reasonCode: 'daily-limit-reached' })
  })
})
