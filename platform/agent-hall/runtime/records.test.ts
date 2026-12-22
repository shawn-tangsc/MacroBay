/**
 * 留痕机械层的判据（设计 §9.6）：入参无机械字段、版本以库为准、冲突重试、合并语义、跨库事后补不抛。
 *
 * 用一个内存假端口，把「三路并发撞版本」「内存快照冲掉别人写的键」这两次真机事故的形状直接造出来。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
  appendMergedVersion,
  appendNextVersion,
  configureWorkRecordRuntime,
  hasTerminalRecord, 
  recordLateWork,
  recordWork,
  resetWorkRecordRuntimeForTests,
  withWorkRecordTransaction,
  type WorkRecordStorePort
} from './records'

type Row = Readonly<{ revision: number; occurredAt: string; payload?: Readonly<Record<string, unknown>>; event: string }>

function createFakeStore(overrides: Partial<WorkRecordStorePort> = {}) {
  const rows = new Map<string, Row[]>()
  const appended: Row[] = []
  const collisions = new Set<number>()
  let failNext = 0
  const port: WorkRecordStorePort = {
    latestOf: (workKey) => rows.get(workKey)?.at(-1),
    append: (input) => {
      if (collisions.has(input.revision)) {
        collisions.delete(input.revision)
        // 模拟另一路刚写好这一版：库里已经有它，重读时能看到。
        const list = rows.get(input.workKey) ?? []
        rows.set(input.workKey, [...list, { revision: input.revision, occurredAt: input.occurredAt, event: 'update' }])
        throw new Error('UNIQUE constraint failed: work_key, revision')
      }
      if (failNext > 0) {
        failNext -= 1
        throw new Error('disk full')
      }
      const list = rows.get(input.workKey) ?? []
      const row: Row = {
        revision: input.revision,
        occurredAt: input.occurredAt,
        event: input.event,
        ...(input.payload === undefined ? {} : { payload: input.payload })
      }
      rows.set(input.workKey, [...list, row])
      appended.push(row)
      return appended.length
    },
    hasRowAt: (workKey, occurredAt) => (rows.get(workKey) ?? []).some((row) => row.occurredAt === occurredAt),
    hasTerminalRow: (workKey) => (rows.get(workKey) ?? []).some((row) => row.event === 'finish' || row.event === 'fail' || row.event === 'stop'),
    transaction: (run) => run(),
    ...overrides
  }
  return { port, rows, appended, collisions, failOnNextWrite: () => { failNext += 1 } }
}

const baseInput = {
  workKey: 'chain-1',
  actorId: 'lead-a',
  event: 'start' as const,
  occurredAt: '2026-12-17T10:00:00.000Z',
  titleKey: 'title.key'
}

beforeEach(() => {
  resetWorkRecordRuntimeForTests()
})

describe('留痕机械层', () => {
  it('recordWork：版本以库为准（首版 1，之后 +1），入参没有版本字段也能写', () => {
    const fake = createFakeStore()
    configureWorkRecordRuntime(fake.port)
    expect(recordWork(baseInput)).toMatchObject({ state: 'written', revision: 1 })
    expect(recordWork({ ...baseInput, event: 'finish' })).toMatchObject({ state: 'written', revision: 2 })
    expect(fake.rows.get('chain-1')?.map((row) => row.revision)).toEqual([1, 2])
  })

  it('appendNextVersion：撞版本会重读重试，最终写进更大的版本', () => {
    const fake = createFakeStore()
    configureWorkRecordRuntime(fake.port, () => undefined)
    recordWork(baseInput)
    fake.collisions.add(2) // 下一版被别的路占用了
    const result = appendNextVersion({ ...baseInput, event: 'update' })
    expect(result).toMatchObject({ state: 'written', revision: 3 })
    expect(fake.rows.get('chain-1')?.map((row) => row.revision)).toEqual([1, 2, 3])
  })

  it('appendMergedVersion：merge 拿到的是写这一刻库里最新一版 payload（不是内存快照）', () => {
    const fake = createFakeStore()
    configureWorkRecordRuntime(fake.port)
    recordWork({ ...baseInput, payload: { a: 1 } })
    const seen: Array<Readonly<Record<string, unknown>> | undefined> = []
    appendMergedVersion({ ...baseInput, event: 'update', payload: { b: 2 } }, (latest) => {
      seen.push(latest)
      return { ...(latest ?? {}), b: 2 }
    })
    expect(seen[0]).toEqual({ a: 1 })
    expect(fake.rows.get('chain-1')?.at(-1)?.payload).toEqual({ a: 1, b: 2 })
  })

  it('recordLateWork：同一 (workKey, occurredAt) 只写一次；写失败只记日志、不抛', () => {
    const fake = createFakeStore()
    const logs: string[] = []
    configureWorkRecordRuntime(fake.port, (event) => logs.push(event))
    const late = { ...baseInput, event: 'finish' as const }
    expect(recordLateWork(late)).toMatchObject({ state: 'written' })
    expect(recordLateWork(late)).toEqual({ state: 'skipped', reason: 'duplicate' })

    fake.failOnNextWrite()
    expect(recordLateWork({ ...late, occurredAt: '2026-12-17T11:00:00.000Z' })).toEqual({
      state: 'skipped',
      reason: 'write-failed'
    })
    expect(logs).toContain('agent-hall.late-write-failed')
  })

  it('事务与「已有终态」判据都从端口来（机械层自己不开事务、不拼 SQL）', () => {
    const fake = createFakeStore()
    configureWorkRecordRuntime(fake.port)
    let ran = false
    withWorkRecordTransaction(() => {
      ran = true
    })
    expect(ran).toBe(true)
    recordWork(baseInput)
    expect(hasTerminalRecord('chain-1')).toBe(false)
    recordWork({ ...baseInput, event: 'finish' })
    expect(hasTerminalRecord('chain-1')).toBe(true)
  })

  it('没配置运行时：直接说清楚（不静默丢一行）', () => {
    expect(() => recordWork(baseInput)).toThrow(/runtime is not configured/u)
  })
})
