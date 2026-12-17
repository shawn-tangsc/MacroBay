/**
 * 详情投影端口的判据：三种结果必须分开（没有 / 没读到 / 有），注册期 fail-fast。
 *
 * 这几条各自挡住一种会让界面撒谎的实现：
 *  - 未注册当成「没有」→ 读者以为这条记录确实没详情；
 *  - 抛错也当成「没有」→ 读者以为详情不存在，而其实是我们读不到；
 *  - `bodyRetentionDays` 缺省兜一个值 → 静默改变正文保留期（会删数据的差异）。
 */
import { beforeEach, describe, expect, it } from 'vitest'

import {
  projectSessionSlotDelayed,
  projectWorkLogDetailSlot,
  registerWorkLogDetailProjection,
  resetWorkLogDetailProjectionForTests,
  workLogBodyRetentionDays,
  workLogDetailProjection,
  type WorkLogDetailPointer
} from './detailProjection'

const POINTER: WorkLogDetailPointer = {
  actorKey: 'lead-a',
  eventKind: 'work',
  detailRef: { runId: 'run-1' },
  workKey: 'chain-1',
  revision: 2
}

beforeEach(() => {
  resetWorkLogDetailProjectionForTests()
})

describe('详情投影端口', () => {
  it('未注册：每个槽都是「不出现」，不是「没读到」', () => {
    expect(workLogDetailProjection()).toBeUndefined()
    expect(workLogBodyRetentionDays()).toBeUndefined()
    expect(projectWorkLogDetailSlot('rowDetail', POINTER)).toEqual({ state: 'absent' })
    expect(projectWorkLogDetailSlot('analysisBody', POINTER)).toEqual({ state: 'absent' })
    expect(projectWorkLogDetailSlot('interpretationBody', POINTER)).toEqual({ state: 'absent' })
    expect(projectSessionSlotDelayed({ session: {}, queuedAt: 'x', timeZone: 'UTC' })).toEqual({ state: 'absent' })
  })

  it('注册后：有值给 ok，实现说 undefined 就是「确实没有」', () => {
    registerWorkLogDetailProjection({
      rowDetail: (row) => (row.revision === 2 ? { summary: 'ok' } : undefined),
      analysisBody: () => ({ paragraphs: ['a'] }),
      interpretationBody: () => '正文',
      bodyRetentionDays: 30
    })
    expect(projectWorkLogDetailSlot('rowDetail', POINTER)).toEqual({ state: 'ok', value: { summary: 'ok' } })
    expect(projectWorkLogDetailSlot('rowDetail', { ...POINTER, revision: 9 })).toEqual({ state: 'absent' })
    expect(projectWorkLogDetailSlot('analysisBody', POINTER)).toEqual({
      state: 'ok',
      value: { paragraphs: ['a'] }
    })
    expect(workLogBodyRetentionDays()).toBe(30)
  })

  it('注册了但抛错：该槽「没读到」，其它槽不受影响', () => {
    registerWorkLogDetailProjection({
      rowDetail: () => {
        throw new Error('db closed')
      },
      analysisBody: () => ({ paragraphs: ['still here'] }),
      bodyRetentionDays: 7
    })
    expect(projectWorkLogDetailSlot('rowDetail', POINTER)).toEqual({ state: 'unavailable', reason: 'db closed' })
    expect(projectWorkLogDetailSlot('analysisBody', POINTER)).toMatchObject({ state: 'ok' })
  })

  it('场次延迟：没注册/认不出 = 不出现；抛错 = 没读到', () => {
    registerWorkLogDetailProjection({
      sessionSlotDelayed: (input) => {
        if ((input.session as { kind?: string }).kind === 'unknown') return undefined
        throw new Error('bad slot')
      },
      bodyRetentionDays: 1
    })
    expect(projectSessionSlotDelayed({ session: { kind: 'unknown' }, queuedAt: 'x', timeZone: 'UTC' })).toEqual({
      state: 'absent'
    })
    expect(projectSessionSlotDelayed({ session: { kind: 'ok' }, queuedAt: 'x', timeZone: 'UTC' })).toEqual({
      state: 'unavailable',
      reason: 'bad slot'
    })
  })

  it('支持晚期绑定的 provider（读口按 store 取，不必共用全局注册）', () => {
    registerWorkLogDetailProjection({ rowDetail: () => ({ global: true }), bodyRetentionDays: 3 })
    const later = () => ({ rowDetail: () => ({ storeScoped: true }), bodyRetentionDays: 9 })
    expect(projectWorkLogDetailSlot('rowDetail', POINTER, later)).toEqual({ state: 'ok', value: { storeScoped: true } })
    expect(projectWorkLogDetailSlot('rowDetail', POINTER)).toEqual({ state: 'ok', value: { global: true } })
  })

  it('bodyRetentionDays 必填且必须是正数（缺了启动即抛）', () => {
    expect(() =>
      registerWorkLogDetailProjection({ bodyRetentionDays: 0 })
    ).toThrow(/bodyRetentionDays/u)
    expect(() =>
      registerWorkLogDetailProjection({ bodyRetentionDays: Number.NaN })
    ).toThrow(/bodyRetentionDays/u)
  })
})
