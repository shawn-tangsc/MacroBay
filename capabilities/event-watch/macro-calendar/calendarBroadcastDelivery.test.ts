import { describe, expect, it } from 'vitest'

import { calendarBroadcastDelivery } from './calendarBroadcastDelivery'

/**
 * 「手机那一跳到底成了没有」（用户 2026-12-06：殿上写着「已发布」，手机没收到）。
 *
 * 这条判据存在的理由只有一个：**提交成功 ≠ 手机收到**。所以下面每个用例都钉一种回执，
 * 改回「只要 kind === 'accepted' 就算发出去」时全红。
 */
describe('播报投递回执：只有手机那一跳被受理才算发出去', () => {
  it('受理并给了回执 → 发出去过', () => {
    expect(calendarBroadcastDelivery({
      kind: 'accepted', delivery: { push: { state: 'sent-accepted' } }
    })).toEqual({ delivered: true, state: 'sent-accepted' })
  })

  it('发出去了但没拿到回执 → 也算发出去过（「拿不到」不是「没有」）', () => {
    expect(calendarBroadcastDelivery({
      kind: 'accepted', delivery: { push: { state: 'sent-unconfirmed' } }
    })).toEqual({ delivered: true, state: 'sent-unconfirmed' })
  })

  it('通道拒收 → 没发出去，原因原样带回（2026-12-06 20:00 那条就是 channel-rejected）', () => {
    expect(calendarBroadcastDelivery({
      kind: 'accepted', delivery: { push: { state: 'failed', reason: 'channel-rejected' } }
    })).toEqual({ delivered: false, state: 'failed', reason: 'channel-rejected' })
  })

  it('退避隔离没调用端口（queued）→ 没发出去，原因是退避', () => {
    expect(calendarBroadcastDelivery({
      kind: 'accepted', delivery: { push: { state: 'queued', reason: 'push-backoff' } }
    })).toEqual({ delivered: false, state: 'queued', reason: 'push-backoff' })
  })

  it('回执里根本没排手机（没有 push 字段）→ 没发出去，不写成「已发布」', () => {
    expect(calendarBroadcastDelivery({ kind: 'accepted' }))
      .toEqual({ delivered: false, reason: 'push-not-attempted' })
  })

  it('合并（同键已由前一次提交处理）→ 不是失败，也不是这次的投递', () => {
    // 2026-12-15 真机：单档 15 分钟窗连中三拍，第 2/3 拍平台回 `merged`，
    // 以前这里落 `push-not-attempted`，一天写出 9 条假失败。合并要自成一档：
    // 既不许当成功写 `delivered`，也不许当失败写 `failed`。
    expect(calendarBroadcastDelivery({ kind: 'merged', recordId: 'r1', occurrenceCount: 2, mergedEventTypes: [] }))
      .toEqual({ delivered: false, merged: true, reason: 'dedupe-key-merged' })
    expect(calendarBroadcastDelivery({
      kind: 'merged', recordId: 'r1', occurrenceCount: 2, mergedEventTypes: [], mergedBy: 'minimum-gap-active'
    })).toEqual({ delivered: false, merged: true, reason: 'dedupe-key-merged' })
  })

  it('被拒 / 让渡 / 折叠 / 空回执 → 都没发出去，且各带自己的码', () => {
    expect(calendarBroadcastDelivery({ kind: 'rejected', reason: 'daily-limit-reached' }))
      .toEqual({ delivered: false, reason: 'daily-limit-reached' })
    expect(calendarBroadcastDelivery({ kind: 'delegated' })).toEqual({ delivered: false, reason: 'delegated' })
    expect(calendarBroadcastDelivery({ kind: 'collapsed' })).toEqual({ delivered: false, reason: 'collapsed' })
    expect(calendarBroadcastDelivery(undefined)).toEqual({ delivered: false, reason: 'no-receipt' })
  })
})
