import { afterEach, describe, expect, it } from 'vitest'

import {
  groupTaskRowInputOf,
  groupTaskWorkKey,
  isGroupTaskWorkKey,
  recordGroupTaskRow,
  type GroupTaskRecordRow
} from './groupTaskRecord'
import { configureWorkRecordRuntime, resetWorkRecordRuntimeForTests } from '../runtime/records'

const base = {
  workKey: 'group:room-1',
  actorKey: 'actor-a',
  occurredAt: '2026-12-18T08:00:00.000Z',
  titleKey: 'group.task.leg'
} as const

describe('group task record contract', () => {
  it('pins the group workKey prefix and rejects an empty id', () => {
    expect(groupTaskWorkKey('room-1')).toBe('group:room-1')
    expect(isGroupTaskWorkKey('group:room-1')).toBe(true)
    expect(isGroupTaskWorkKey('postgen:room-1')).toBe(false)
    expect(() => groupTaskWorkKey('   ')).toThrow(/non-empty group id/)
  })

  it('builds one leg row as a handoff (who -> to, duration in payload)', () => {
    const row: GroupTaskRecordRow = { ...base, kind: 'leg', to: 'actor-b', durationMs: 1200, payload: { step: 'draft' } }
    expect(groupTaskRowInputOf(row)).toMatchObject({
      workKey: 'group:room-1',
      actorId: 'actor-a',
      event: 'handoff',
      handoff: { to: 'actor-b' },
      payload: { step: 'draft', durationMs: 1200 }
    })
  })

  it('builds the accepting leg as a start carrying acceptedFrom + parentRevision', () => {
    const row: GroupTaskRecordRow = { ...base, actorKey: 'actor-b', kind: 'accept', acceptedFrom: 'actor-a', parentRevision: 1 }
    expect(groupTaskRowInputOf(row)).toMatchObject({
      workKey: 'group:room-1',
      actorId: 'actor-b',
      event: 'start',
      acceptedFrom: 'actor-a',
      parentRevision: 1
    })
  })

  it('maps close outcomes to the shared lifecycle events and keeps the reason key', () => {
    const close = (outcome: 'succeeded' | 'failed' | 'stopped') =>
      groupTaskRowInputOf({ ...base, kind: 'close', outcome, reasonKey: 'group.task.reason.done' })
    expect(close('succeeded')).toMatchObject({ event: 'finish', reasonKey: 'group.task.reason.done' })
    expect(close('failed')).toMatchObject({ event: 'fail', reasonKey: 'group.task.reason.done' })
    expect(close('stopped')).toMatchObject({ event: 'stop', reasonKey: 'group.task.reason.done' })
  })

  it('writes through the one unified entry and lets the mechanics assign the revision', () => {
    const appended: unknown[] = []
    configureWorkRecordRuntime({
      latestOf: () => undefined,
      append: (input) => { appended.push(input); return 7 },
      hasRowAt: () => false,
      hasTerminalRow: () => false,
      transaction: (run) => run()
    })
    try {
      const result = recordGroupTaskRow({ ...base, kind: 'leg', to: 'actor-b' })
      expect(result).toEqual({ state: 'written', revision: 1, seq: 7 })
      expect(appended).toHaveLength(1)
      expect(appended[0]).toMatchObject({
        workKey: 'group:room-1',
        actorKey: 'actor-a',
        event: 'handoff',
        revision: 1,
        handoff: { to: 'actor-b' }
      })
    } finally {
      resetWorkRecordRuntimeForTests()
    }
  })

  it('串成一条链：发起 → 各棒交接（handoff + acceptedFrom）→ 收口', () => {
    const appended: Array<Record<string, unknown>> = []
    const latest = new Map<string, { revision: number }>()
    configureWorkRecordRuntime({
      latestOf: (workKey) => latest.get(workKey),
      append: (input) => {
        appended.push(input as unknown as Record<string, unknown>)
        latest.set(input.workKey, { revision: input.revision })
        return appended.length
      },
      hasRowAt: () => false,
      hasTerminalRow: () => false,
      transaction: (run) => run()
    })
    try {
      const workKey = groupTaskWorkKey('room-chain')
      recordGroupTaskRow({ workKey, actorKey: 'a', kind: 'start', occurredAt: base.occurredAt, titleKey: 't.start' })
      recordGroupTaskRow({ workKey, actorKey: 'a', kind: 'leg', to: 'b', durationMs: 5, occurredAt: base.occurredAt, titleKey: 't.leg' })
      recordGroupTaskRow({ workKey, actorKey: 'b', kind: 'accept', acceptedFrom: 'a', parentRevision: 2, occurredAt: base.occurredAt, titleKey: 't.accept' })
      recordGroupTaskRow({ workKey, actorKey: 'b', kind: 'leg', to: 'c', durationMs: 7, occurredAt: base.occurredAt, titleKey: 't.leg' })
      recordGroupTaskRow({ workKey, actorKey: 'c', kind: 'close', outcome: 'succeeded', reasonKey: 't.done', occurredAt: base.occurredAt, titleKey: 't.close' })
    } finally {
      resetWorkRecordRuntimeForTests()
    }
    expect(appended.map((row) => [row.revision, row.event])).toEqual([
      [1, 'start'],
      [2, 'handoff'],
      [3, 'start'],
      [4, 'handoff'],
      [5, 'finish']
    ])
    expect(appended.every((row) => row.workKey === 'group:room-chain')).toBe(true)
    expect(appended[1]).toMatchObject({ handoff: { to: 'b' } })
    expect(appended[2]).toMatchObject({ acceptedFrom: 'a', parentRevision: 2 })
    expect(appended[4]).toMatchObject({ reasonKey: 't.done' })
  })
})

afterEach(() => resetWorkRecordRuntimeForTests())
