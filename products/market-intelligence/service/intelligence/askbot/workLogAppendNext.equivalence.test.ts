/**
 * 机制搬家的**对偶**判据：同一个输入，旧算法（搬迁前那份，原样抄在这里）与新实现写出的行逐列相等。
 *
 * 为什么抄一份旧实现：只断「新实现能写」证明不了搬家没改语义；两次真机事故（撞版本、payload 被
 * 内存快照冲掉）都发生在这一小段逻辑里，所以要用差分用例钉住。
 */
import { describe, expect, it } from 'vitest'

import type { WorkLogEntryInput } from '../../../contracts/workLog'
import { appendMergedVersion, appendNextVersion } from './workLogAppendNext'

type Row = { revision: number; payload?: Record<string, unknown>; eventKind: string; status: string }

function fakeStore(collideAtRevision?: number) {
  const rows: Row[] = [{ revision: 1, payload: { a: 1 }, eventKind: 'ai-action', status: 'running' }]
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

/** 搬迁前的实现（逐字抄自 `askbot/workLogAppendNext.ts` 旧版），只用于差分。 */
function oldAppendMergedVersion(
  workLog: ReturnType<typeof fakeStore>['store'],
  entry: WorkLogEntryInput,
  merge: (latest: Readonly<Record<string, unknown>> | undefined) => Readonly<Record<string, unknown>> | undefined,
  options: { fallbackRevision?: number } = {}
): number | undefined {
  const detail = workLog.detail
  let revision = options.fallbackRevision ?? entry.revision
  const latestPayloadOf = () => {
    try {
      return detail(entry.workKey).items.at(-1)
    } catch {
      return undefined
    }
  }
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    const latest = latestPayloadOf()
    const next = latest === undefined ? revision : Math.max(latest.revision + 1, 1)
    const payload = merge(latest?.payload) ?? entry.payload
    try {
      workLog.appendWorkLog({ ...entry, revision: next, ...(payload === undefined ? {} : { payload }) } as WorkLogEntryInput)
      return next
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      if (!message.includes('UNIQUE constraint failed')) return undefined
      revision = next + 1
    }
  }
  return undefined
}

const ENTRY: WorkLogEntryInput = {
  workKey: 'chain-1',
  revision: 1,
  actorKey: 'zodiac-rat',
  occurredAt: '2026-12-17T10:00:00.000Z',
  recordedAt: '2026-12-17T10:00:00.000Z',
  titleKey: 'title.key',
  eventKind: 'ai-action',
  status: 'running'
}

describe('版本算法搬家：旧/新差分', () => {
  it('普通下一版：写出的行逐列相等', () => {
    const oldStore = fakeStore()
    const newStore = fakeStore()
    const oldRevision = oldAppendMergedVersion(oldStore.store, ENTRY, () => ({ b: 2 }))
    const newRevision = appendMergedVersion(newStore.store, ENTRY, () => ({ b: 2 }))
    expect(newRevision).toBe(oldRevision)
    expect(newStore.rows).toEqual(oldStore.rows)
  })

  it('撞版本：重读重试后写到的版本与行内容都相等', () => {
    const oldStore = fakeStore(2)
    const newStore = fakeStore(2)
    const oldRevision = oldAppendMergedVersion(oldStore.store, ENTRY, (latest) => ({ ...(latest ?? {}), b: 2 }))
    const newRevision = appendMergedVersion(newStore.store, ENTRY, (latest) => ({ ...(latest ?? {}), b: 2 }))
    expect(newRevision).toBe(3)
    expect(newRevision).toBe(oldRevision)
    expect(newStore.rows).toEqual(oldStore.rows)
  })

  it('三路顺序写同一个 workKey：版本不撞、不丢行（1→2→3→4）', () => {
    const fake = fakeStore()
    appendNextVersion(fake.store, ENTRY)
    appendNextVersion(fake.store, ENTRY)
    appendNextVersion(fake.store, ENTRY)
    expect(fake.rows.map((row) => row.revision)).toEqual([1, 2, 3, 4])
  })
})
