/**
 * 首页带哨兵分页：哨兵只并入返回 items，不改变 `nextBeforeSeq`。
 * 复现场景：首屏 20 条常规行 + 一条更旧的哨兵；若游标取合并后最旧 seq，会从哨兵之前翻页，
 * 中间整段可汇报行全部丢失。
 */
import { DatabaseSync } from 'node:sqlite'

import { afterEach, describe, expect, it } from 'vitest'

import { createWorkLogActorPolicy, type RosterAgent } from '../contracts/actorRoster'
import { ensureWorkLogSchema, recordWork } from '../store/workLogStore'
import { createWorkLogReader } from './workLogReader'

const text = (value: string) => ({ 'zh-CN': value, 'en-US': value })
const ROSTER: RosterAgent[] = [
  { agentId: 'lead-a', capabilityId: 'cap-a', role: 'lead', title: text('甲'), order: 1 },
  { agentId: 'lead-b', capabilityId: 'cap-b', role: 'lead', title: text('乙'), order: 2 }
]
const policy = createWorkLogActorPolicy({ list: () => ROSTER })
const AT = '2026-12-22T10:00:00.000Z'

let database: DatabaseSync
afterEach(() => database.close())

function write(workKey: string, actorKey: string): number {
  return recordWork(database, policy, {
    workKey,
    revision: 1,
    actorKey,
    event: 'finish',
    occurredAt: AT,
    recordedAt: AT,
    titleKey: 'title.key',
    titleParams: { object: `对象-${workKey}` }
  })
}

describe('workLogListQuery 哨兵分页', () => {
  it('哨兵比常规页最旧还旧：nextBeforeSeq 取常规页最旧，下一页接上且不丢行', () => {
    database = new DatabaseSync(':memory:')
    ensureWorkLogSchema(database, policy)
    // 先写更早的哨兵行（lead-b），再写 100 条常规行（lead-a）。
    const sentinelSeq = write('sentinel-b', 'lead-b')
    const regular: Array<{ seq: number; workKey: string }> = []
    for (let index = 0; index < 100; index += 1) {
      const workKey = `regular-${index}`
      regular.push({ seq: write(workKey, 'lead-a'), workKey })
    }
    const reader = createWorkLogReader(database, { leadActorKeys: ['lead-a', 'lead-b'] })
    const first = reader.list({ limit: 20, reportableOnly: true, homeSentinels: true })
    // 哨兵仍在返回的 items 里。
    expect(first.items.some((item) => item.workKey === 'sentinel-b')).toBe(true)
    // 游标是常规页最旧那条（20 条常规行里最早的一条），不是更旧的哨兵 seq。
    const oldestRegular = regular[regular.length - 20]!
    expect(first.nextBeforeSeq).toBe(oldestRegular.seq)
    expect(first.nextBeforeSeq).not.toBe(sentinelSeq)
    expect(first.hasMore).toBe(true)

    const second = reader.list({ beforeSeq: first.nextBeforeSeq!, limit: 20, reportableOnly: true })
    expect(second.items).toHaveLength(20)
    // 紧邻常规页最旧的那一条（regular-79）必须在第二页，而不是被跳过去。
    expect(second.items.some((item) => item.workKey === 'regular-79')).toBe(true)
    const secondKeys = new Set(second.items.map((item) => item.workKey))
    expect([...secondKeys].every((key) => key !== 'regular-99')).toBe(true)
  })
})
