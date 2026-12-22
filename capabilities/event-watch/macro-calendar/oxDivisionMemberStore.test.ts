import { describe, expect, it } from 'vitest'

import { type OxDivisionMember, createOxDivisionMember } from '@capabilities/event-watch/browser'
import {
  createOxDivisionMemberStore, oxDivisionFixedMembers, oxDivisionMemberNameOf, oxDivisionNameTable
} from './oxDivisionMemberStore'

/**
 * **小弟按角色固定（两只常驻）**（用户 2026-12-13：「你最多也就这几个」）。
 *
 * 旧口径「一条任务派一只」让殿里长出了二十多只（韧角/钝角/锐角……全是待命·失败）。
 * 新口径：成员只有两只（取证 / 校验，名字从角色表取），任务不再创建成员；一只可以同时领多条，
 * 「在干几条」＝`activeTasks.length`；存量的多出来的一律归档（不删）。
 */
const t0 = Date.parse('2026-12-13T00:00:00.000Z')
const hour = 60 * 60 * 1_000

function storage(initial: readonly OxDivisionMember[] = []) {
  let rows: readonly OxDivisionMember[] = initial
  return {
    readAll: async () => rows,
    writeAll: async (next: readonly OxDivisionMember[]) => { rows = next },
    rows: () => rows
  }
}

/** 旧口径派生出来的成员（名字是任务键、id 由任务键派生的那种）。 */
function legacyMemberOf(taskKey: string): OxDivisionMember {
  return createOxDivisionMember({
    memberId: `ox-${taskKey.slice(0, 12)}`, name: '韧角', duty: '补actual',
    createdAt: '2026-12-10T00:00:00.000Z', status: 'idle', attempts: 3
  })
}

const task = (key: string) => ({ taskKey: key, name: key, duty: '补时刻' })

describe('小弟按角色固定：两只常驻', () => {
  it('① 连派 5 条不同 taskKey → 在册仍然是 2 只（取证 / 校验），任务挂在成员身上', async () => {
    const store = createOxDivisionMemberStore(storage())
    for (const key of ['a', 'b', 'c', 'd', 'e']) await store.ensureTask(task(key), t0)
    const members = await store.list()
    const active = members.filter((member) => member.status !== 'archived')
    expect(active, '一活一只就红：连派 5 条只许两只').toHaveLength(2)
    expect(new Set(active.map((member) => member.name)))
      .toEqual(new Set(oxDivisionFixedMembers.map((member) => member.name)))
    const working = active.filter((member) => member.status === 'working')
    expect(working, '取证角手上 5 条').toHaveLength(1)
    expect(working[0]!.activeTasks).toHaveLength(5)
  })

  it('② 同一只同时领 3 条 → working、计数 3；结算一条仍 2；全结算回 idle', async () => {
    const store = createOxDivisionMemberStore(storage())
    const owner = await store.ensureTask(task('t1'), t0)
    await store.ensureTask(task('t2'), t0)
    await store.ensureTask(task('t3'), t0)
    expect((await store.list()).find((member) => member.memberId === owner.memberId)?.activeTasks)
      .toHaveLength(3)

    const afterOne = await store.settle({ memberId: owner.memberId, outcome: 'done', taskKey: 't1' }, t0 + hour)
    expect(afterOne?.status, '手上还有活就仍是 working').toBe('working')
    expect(afterOne?.activeTasks).toEqual(['t2', 't3'])
    await store.settle({ memberId: owner.memberId, outcome: 'failed', taskKey: 't2' }, t0 + hour)
    const idle = await store.settle({ memberId: owner.memberId, outcome: 'failed', taskKey: 't3' }, t0 + hour)
    expect(idle?.status, '全结算回待命').toBe('idle')
    expect(idle?.activeTasks).toEqual([])
  })

  it('③ 存量二十多只按派生 id 出生的成员 → 归档（不删），默认列表只剩两只', async () => {
    const legacy = Array.from({ length: 22 }, (_, index) => legacyMemberOf(`task-${index}`))
    const backing = storage(legacy)
    const store = createOxDivisionMemberStore(backing)
    const members = await store.list()
    expect(members, '存量不许删：行数 = 22 + 2 只常驻').toHaveLength(24)
    expect(members.filter((member) => member.status === 'archived')).toHaveLength(22)
    expect(members.filter((member) => member.status !== 'archived')).toHaveLength(2)
    expect(backing.rows().filter((member) => member.status === 'archived')).toHaveLength(22)
  })

  it('④ 重启后成员不变：同一份存储里两只常驻同 id 同名，不重复长出第三只', async () => {
    const backing = storage()
    const first = await createOxDivisionMemberStore(backing).list()
    const second = await createOxDivisionMemberStore(backing).list()
    const keyOf = (list: readonly OxDivisionMember[]): string[] =>
      list.map((member) => `${member.memberId}|${member.name}`).sort()
    expect(keyOf(second)).toEqual(keyOf(first))
    expect(second.filter((member) => member.status !== 'archived')).toHaveLength(2)
  })
})

describe('名字与保留名（沿用 2026-12-11 的口径）', () => {
  it('固定两只的名字来自角色表；动态取名函数再也不会生成保留名', () => {
    expect(oxDivisionFixedMembers).toHaveLength(2)
    expect([...oxDivisionNameTable]).not.toContain('铁')
    expect([...oxDivisionNameTable]).not.toContain('弯')
    for (let index = 0; index < 200; index += 1) {
      const name = oxDivisionMemberNameOf(`task-${index}`)
      expect(['铁角', '弯角']).not.toContain(name)
    }
  })
})
