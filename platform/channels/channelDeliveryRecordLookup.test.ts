import { describe, expect, it, vi } from 'vitest'

import {
  CHANNEL_DELIVERY_RECORD_LIMIT,
  findChannelDeliveryRecords
} from './channelDeliveryRecordLookup'

/**
 * 投递记录只读反查的判据（2026-12-10）：
 * a 不给 sourceId → 最近几条（按创建倒序），只带通道过滤时 SQL 只含那一项
 * b 给 sourceId → 按这一单反查（byJudgement），两项条件都在
 * c 三态映射：skipped 带 skipReason、failed 带 errorCode、pending/unknown 一个原因字段都不带
 * d limit 只降不升（>50 记 50，<1 记 1，缺省 20）
 */
function fakeDatabase(rows: unknown[]) {
  const all = vi.fn((..._params: Array<string | number>) => rows)
  const prepare = vi.fn((_sql: string) => ({ all }))
  return { database: { connection: { prepare } }, prepare, all }
}

describe('频道投递记录：只读反查', () => {
  it('a 不给 sourceId → 最近几条，只带通道过滤', () => {
    const { database, prepare, all } = fakeDatabase([])
    findChannelDeliveryRecords(database, { channelId: 'channel-a', limit: 5 })
    const sql = prepare.mock.calls[0]?.[0] as string
    expect(sql).toContain('from channel_delivery_attempts')
    expect(sql).toContain('where channel_id = ?')
    expect(sql).toContain('order by created_at desc')
    // 正文永不出现在查询里：这一层只交状态。
    expect(sql).not.toContain('text_ciphertext')
    expect(all).toHaveBeenCalledWith('channel-a', 5)
  })

  it('b 给 sourceId → 按这一单反查（byJudgement）', () => {
    const { database, all } = fakeDatabase([])
    findChannelDeliveryRecords(database, { channelId: 'channel-a', sourceId: 'dispatch-9', limit: 3 })
    expect(all).toHaveBeenCalledWith('channel-a', 'dispatch-9', 3)
  })

  it('c 三态映射：skipped 带 skipReason、failed 带 errorCode、未知态一个都不带', () => {
    const { database } = fakeDatabase([
      { status: 'skipped', attempt_count: 1, send_revision: 0, source_type: 'inbound-reply', source_id: 'd1', completed_at: 'T1', stable_error_code: 'delivery-empty-output' },
      { status: 'failed', attempt_count: 2, send_revision: 3, source_type: 'agent-notify', source_id: null, completed_at: 'T2', stable_error_code: 'transport-500' },
      { status: 'unknown-after-send', attempt_count: 1, send_revision: 1, source_type: 'agent-notify', source_id: 'd3', completed_at: null, stable_error_code: 'delivery-send-lease-expired' }
    ])
    const records = findChannelDeliveryRecords(database, {})
    expect(records[0]).toMatchObject({ status: 'skipped', skipReason: 'delivery-empty-output', attemptCount: 1 })
    expect(records[1]).toMatchObject({ status: 'failed', errorCode: 'transport-500', sendRevision: 3 })
    // 「交出去了但不知道到没到」既不是失败也不是已发送：不许多一个原因字段把它说死。
    expect(records[2]).toEqual({
      status: 'unknown-after-send',
      attemptCount: 1,
      sendRevision: 1,
      sourceType: 'agent-notify',
      sourceId: 'd3',
      completedAt: null
    })
  })

  it('d limit 只降不升', () => {
    const big = fakeDatabase([])
    findChannelDeliveryRecords(big.database, { limit: 999 })
    expect(big.all.mock.calls[0]?.at(-1)).toBe(CHANNEL_DELIVERY_RECORD_LIMIT.max)
    const small = fakeDatabase([])
    findChannelDeliveryRecords(small.database, { limit: 0 })
    expect(small.all.mock.calls[0]?.at(-1)).toBe(1)
    const none = fakeDatabase([])
    findChannelDeliveryRecords(none.database, {})
    expect(none.all.mock.calls[0]?.at(-1)).toBe(CHANNEL_DELIVERY_RECORD_LIMIT.default)
  })
})
