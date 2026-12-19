/**
 * 「写下一版」机制的判据（从产品薄壳 `askbot/workLogAppendNext` 迁来，C8）：
 * 版本以库为准、UNIQUE 撞车重读重试、没有 detail 时按传入起点写、payload 以写这一刻最新一版为底合并。
 *
 * 两条真机事故在这里钉住：
 *  1. 三路各自算版本号，撞上同一 revision 就 `UNIQUE constraint failed`，记录静默丢掉；
 *  2. 内存快照把别人刚写的键冲掉。
 */
import { describe, expect, it } from 'vitest'

import type { WorkLogEntryInput } from '../contracts/workLog'
import { appendVersioned, nextRevisionOfFrom, type VersionedStorePort } from './versionedAppend'

type Row = { revision: number; payload?: Record<string, unknown>; eventKind: string; status: string }

function fakeStore(collideAtRevision?: number) {
  const rows: Row[] = [{ revision: 1, payload: { a: 1 }, eventKind: 'work', status: 'running' }]
  let collided = false
  const store = {
    detail: (workKey: string) => ({
      items: workKey === 'chain-1' ? rows.map((row) => ({ revision: row.revision, payload: row.payload })) : []
    }),
    appendWorkLog: (entry: WorkLogEntryInput) => {
      if (!collided && collideAtRevision !== undefined && entry.revision === collideAtRevision) {
        collided = true
        // 另一路刚写好这一版：库里已有它。
        rows.push({ revision: entry.revision, payload: { other: true }, eventKind: entry.eventKind, status: entry.status })
        throw new Error('UNIQUE constraint failed: agent_hall_work_log.work_key, agent_hall_work_log.revision')
      }
      rows.push({
        revision: entry.revision,
        ...(entry.payload === undefined ? {} : { payload: entry.payload as Record<string, unknown> }),
        eventKind: entry.eventKind,
        status: entry.status
      })
      return entry
    }
  }
  return { store, rows }
}

const entry = (revision: number, status: 'running' | 'failed' = 'running'): WorkLogEntryInput => ({
  workKey: 'chain-1',
  revision,
  actorKey: 'zodiac-snake',
  eventKind: 'work',
  status,
  occurredAt: '2026-12-14T16:00:00.000Z',
  recordedAt: '2026-12-14T16:00:00.000Z',
  titleKey: 'title.key',
  titleParams: { object: 'x' },
  detailRef: {},
  payload: { kind: 'post-generation' }
})

describe('versionedAppend：版本号以库为准，撞了重读重试', () => {
  it('内存计数器过期（要用 1，库里已有 2）→ 按库里现值写成 3，不再撞车', () => {
    const { store, rows } = fakeStore()
    const input = entry(1)
    expect(appendVersioned(store, input, () => input.payload)).toBe(2)
    expect(appendVersioned(store, input, () => input.payload)).toBe(3)
    expect(rows.map((row) => row.revision)).toEqual([1, 2, 3])
  })

  it('真撞车（另一路刚写下同一版）→ 重试一次写成下一版，记录不丢', () => {
    const { store, rows } = fakeStore(2)
    const logs: string[] = []
    const input = entry(1)
    const written = appendVersioned(store, input, (latest) => ({ ...(latest ?? {}), b: 2 }), {
      log: (event: string) => { logs.push(event) }
    })
    expect(written).toBe(3)
    expect(logs).toContain('agent-hall.record-revision-collided')
    expect(rows.map((row) => row.revision)).toEqual([1, 2, 3])
  })

  it('没有 detail 读口时按传入起点写（老调用方不炸）', () => {
    const appended: WorkLogEntryInput[] = []
    const store: VersionedStorePort = {
      appendWorkLog: (input) => { appended.push(input); return input }
    }
    const input = entry(7)
    const written = appendVersioned(store, input, () => input.payload)
    expect(written).toBe(7)
    expect(appended).toHaveLength(1)
    expect(appended[0]!.revision).toBe(7)
  })

  it('nextRevisionOfFrom：库里没有按 fallback，有则取最新一版 + 1', () => {
    const { store } = fakeStore()
    expect(nextRevisionOfFrom(store, 'missing', 5)).toBe(5)
    expect(nextRevisionOfFrom(store, 'chain-1', 1)).toBe(2)
  })
})

/** 搬迁前的实现（逐字抄自旧版 `askbot/workLogAppendNext.ts`），只用于差分。 */
function oldAppendMergedVersion(
  workLog: ReturnType<typeof fakeStore>['store'],
  input: WorkLogEntryInput,
  merge: (latest: Readonly<Record<string, unknown>> | undefined) => Readonly<Record<string, unknown>> | undefined,
  options: { fallbackRevision?: number } = {}
): number | undefined {
  const detail = workLog.detail
  let revision = options.fallbackRevision ?? input.revision
  const latestPayloadOf = () => {
    try {
      return detail(input.workKey).items.at(-1)
    } catch {
      return undefined
    }
  }
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    const latest = latestPayloadOf()
    const next = latest === undefined ? revision : Math.max(latest.revision + 1, 1)
    const payload = merge(latest?.payload) ?? input.payload
    try {
      workLog.appendWorkLog({ ...input, revision: next, ...(payload === undefined ? {} : { payload }) } as WorkLogEntryInput)
      return next
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      if (!message.includes('UNIQUE constraint failed')) return undefined
      revision = next + 1
    }
  }
  return undefined
}

describe('版本算法搬家：旧/新差分', () => {
  it('普通下一版：写出的行逐列相等', () => {
    const oldStore = fakeStore()
    const newStore = fakeStore()
    const oldRevision = oldAppendMergedVersion(oldStore.store, entry(1), () => ({ b: 2 }))
    const newRevision = appendVersioned(newStore.store, entry(1), () => ({ b: 2 }))
    expect(newRevision).toBe(oldRevision)
    expect(newStore.rows).toEqual(oldStore.rows)
  })

  it('撞版本：重读重试后写到的版本与行内容都相等', () => {
    const oldStore = fakeStore(2)
    const newStore = fakeStore(2)
    const oldRevision = oldAppendMergedVersion(oldStore.store, entry(1), (latest) => ({ ...(latest ?? {}), b: 2 }))
    const newRevision = appendVersioned(newStore.store, entry(1), (latest) => ({ ...(latest ?? {}), b: 2 }))
    expect(newRevision).toBe(3)
    expect(newRevision).toBe(oldRevision)
    expect(newStore.rows).toEqual(oldStore.rows)
  })

  it('三路顺序写同一个 workKey：版本不撞、不丢行（1→2→3→4）', () => {
    const fake = fakeStore()
    for (let index = 0; index < 3; index += 1) {
      const input = entry(1)
      appendVersioned(fake.store, input, () => input.payload)
    }
    expect(fake.rows.map((row) => row.revision)).toEqual([1, 2, 3, 4])
  })
})
