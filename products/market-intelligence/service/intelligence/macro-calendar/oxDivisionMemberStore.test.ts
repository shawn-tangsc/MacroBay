import { describe, expect, it } from 'vitest'

import { oxDivisionLifecyclePolicy, type OxDivisionMember } from '../../../contracts/oxDivision'
import {
  createOxDivisionMemberStore, oxDivisionMemberIdOf, oxDivisionMemberNameOf, oxDivisionNameTable,
  oxDivisionReservedNames
} from './oxDivisionMemberStore'

/**
 * 小弟实体的生命周期（Chief 2026-12-10 的五条判据里，①⑤②④ 在这一层）：
 * ① 并发上限：同时建 3 个任务 → 只有 2 个在跑，第 3 个排队；
 * ⑤ 同一任务复用同一小弟（每拍新建即红）；
 * ② 6 次上限：第 7 次不再派、标已放弃；
 * ④ 30 天无动作 → 归档且还在（改成删除即红）。
 * 60 秒超时在 runner 那一侧（`oxDivisionRunner.test.ts`）。
 */
const t0 = Date.parse('2026-12-10T00:00:00.000Z')
const hour = 60 * 60 * 1_000
const day = 24 * hour

function storage(initial: readonly OxDivisionMember[] = []) {
  let rows: readonly OxDivisionMember[] = initial
  return {
    readAll: async () => rows,
    writeAll: async (next: readonly OxDivisionMember[]) => { rows = next },
    rows: () => rows
  }
}

const task = (key: string) => ({ taskKey: key, name: `小弟 ${key}`, duty: '补时刻' })

describe('保留名让给固定角色（2026-12-11）', () => {
  it('动态实例永远不会叫「铁角 / 弯角」——它们已是两个固定角色', () => {
    const reserved = new Set(['铁角', '弯角'])
    // 表头字一个都不能留：留一个字就能生成同名。
    expect([...oxDivisionNameTable]).not.toContain('铁')
    expect([...oxDivisionNameTable]).not.toContain('弯')
    for (let index = 0; index < 200; index += 1) {
      const name = oxDivisionMemberNameOf(`task-${index}`)
      expect(reserved.has(name), `动态实例生成了保留名 ${name}`).toBe(false)
    }
  })
})

describe('小弟实体与生命周期', () => {
  it('⑤ 同一任务每拍都复用同一个小弟：不每拍新建一个', async () => {
    const store = createOxDivisionMemberStore(storage())
    const first = await store.ensureTask(task('release-time:US.CPI.2026-11'), t0)
    const again = await store.ensureTask(task('release-time:US.CPI.2026-11'), t0 + hour)
    expect(again.memberId).toBe(first.memberId)
    expect(again.memberId).toBe(oxDivisionMemberIdOf('release-time:US.CPI.2026-11'))
    await expect(store.list()).resolves.toHaveLength(1)
    // 不同任务才建第二个。
    await store.ensureTask(task('consensus:US.CPI.2026-11'), t0)
    await expect(store.list()).resolves.toHaveLength(2)
  })

  it('① 全局同时最多 2 个在跑：第三条排队，前一条收手后它才被领走', async () => {
    const store = createOxDivisionMemberStore(storage())
    for (const key of ['a', 'b', 'c']) await store.ensureTask(task(key), t0)
    const first = await store.claimDue(t0)
    expect(first.map((member) => member.status)).toEqual(['working', 'working'])
    const later = first.map((member) => member.memberId)
    const queued = (await store.list()).filter((member) => !later.includes(member.memberId))
    expect(queued).toHaveLength(1)
    expect(queued[0]!.status).toBe('idle')

    // 再有空闲容量前，第三条不会被派出去。
    await expect(store.claimDue(t0 + 1_000)).resolves.toEqual([])

    await store.settle({ memberId: first[0]!.memberId, outcome: 'done' }, t0 + 2_000)
    const next = await store.claimDue(t0 + 3_000)
    expect(next.map((member) => member.memberId)).toEqual([queued[0]!.memberId])
  })

  it('② 每条任务最多 6 次：第 6 次失败标已放弃，第 7 次不再派', async () => {
    const store = createOxDivisionMemberStore(storage())
    const member = await store.ensureTask(task('give-up'), t0)
    let at = t0
    for (let round = 1; round <= oxDivisionLifecyclePolicy.maximumAttempts; round += 1) {
      const claimed = await store.claimDue(at)
      expect(claimed).toHaveLength(1)
      expect(claimed[0]!.attempts).toBe(round)
      const settledAt = at + 1_000
      const settled = await store.settle({ memberId: member.memberId, outcome: 'failed' }, settledAt)
      // 下一轮就按「这次收手 + 1 小时」这个到期点去领。
      at = settledAt + hour
      if (round < oxDivisionLifecyclePolicy.maximumAttempts) {
        expect(settled?.status).toBe('idle')
        // 失败后按小时重排：下次最早就在「这次收手 + 1 小时」。
        expect(settled?.nextAttemptAt).toBe(new Date(settledAt + hour).toISOString())
      }
    }
    const last = (await store.list())[0]!
    expect(last.status).toBe('abandoned')
    expect(last.attempts).toBe(oxDivisionLifecyclePolicy.maximumAttempts)
    expect(last.lastActionKey).toMatch(/oxDivisionLastGaveUp$/u)
    // 第 7 次：不再派。
    await expect(store.claimDue(at + 10 * hour)).resolves.toEqual([])
  })

  it('失败后按小时重排：不到一小时不派，过了才派', async () => {
    const store = createOxDivisionMemberStore(storage())
    const member = await store.ensureTask(task('retry'), t0)
    await store.claimDue(t0)
    await store.settle({ memberId: member.memberId, outcome: 'timeout' }, t0 + 60_000)
    expect((await store.list())[0]!.nextAttemptAt).toBe(new Date(t0 + 60_000 + hour).toISOString())
    await expect(store.claimDue(t0 + 60_000 + 30 * 60_000)).resolves.toEqual([])
    await expect(store.claimDue(t0 + 60_000 + hour + 1)).resolves.toHaveLength(1)
  })

  it('④ 30 天没动作标归档：留在组里、可被重新派，但不是删除', async () => {
    const store = createOxDivisionMemberStore(storage())
    const member = await store.ensureTask(task('stale'), t0)
    await store.claimDue(t0)
    await store.settle({ memberId: member.memberId, outcome: 'done' }, t0 + 60_000)
    await expect(store.archiveStale(t0 + 29 * day)).resolves.toBe(0)
    await expect(store.archiveStale(t0 + 31 * day)).resolves.toBe(1)
    const archived = (await store.list())
    expect(archived).toHaveLength(1)
    expect(archived[0]).toMatchObject({ memberId: member.memberId, status: 'archived' })
    expect(archived[0]!.archivedAt).toBe(new Date(t0 + 31 * day).toISOString())
    // 归档的不是「删了」：同一任务再派的时候它被叫醒，id 不变。
    const revived = await store.ensureTask(task('stale'), t0 + 32 * day)
    expect(revived).toMatchObject({ memberId: member.memberId, status: 'idle' })
    expect(revived.archivedAt).toBeUndefined()
  })

  it('写穿：换一个 store 实例，同一份存储里读回来的小弟一模一样', async () => {
    const disk = storage()
    const store = createOxDivisionMemberStore(disk)
    const member = await store.ensureTask(task('persist'), t0)
    await store.claimDue(t0)
    await store.settle({ memberId: member.memberId, outcome: 'done' }, t0 + 1_000)
    const reloaded = await createOxDivisionMemberStore(disk).list()
    expect(reloaded).toHaveLength(1)
    expect(reloaded[0]).toMatchObject({ memberId: member.memberId, status: 'done', attempts: 1 })
    expect(disk.rows()).toHaveLength(1)
  })
})

describe('启动收口：超时仍然 working 的成员', () => {
  it('超过单次任务超时还挂着 working 的，按超时口径回待命并排一小时后重试（次数不加）', async () => {
    const now = Date.now()
    const stale = { memberId: 'ox-stale', name: '卡住的小弟', duty: '补时刻', status: 'working',
      groupKey: 'ox-division', leadAgentId: 'zodiac-ox', createdAt: '2026-12-10T00:00:00.000Z',
      taskKey: 'release-time:X', attempts: 2, lastActionAt: new Date(now - 2 * hour).toISOString() }
    const disk = storage([stale as never])
    const store = createOxDivisionMemberStore(disk)
    const [reconciled] = await store.list()
    expect(reconciled).toMatchObject({ memberId: 'ox-stale', status: 'idle', attempts: 2 })
    expect(reconciled!.nextAttemptAt).toBeDefined()
    expect(reconciled!.lastActionKey).toMatch(/oxDivisionLastTimeout$/u)
    // 收口结果写回盘：重启后下一次读到的是收口后的状态。
    expect(disk.rows()[0]).toMatchObject({ status: 'idle' })
  })

  it('刚领活、还没到超时的不动（别把正在跑的活收掉）', async () => {
    const now = Date.now()
    const fresh = { memberId: 'ox-fresh', name: '在跑的小弟', duty: '补时刻', status: 'working',
      groupKey: 'ox-division', leadAgentId: 'zodiac-ox', createdAt: '2026-12-10T00:00:00.000Z',
      taskKey: 'release-time:Y', attempts: 1, lastActionAt: new Date(now - 1_000).toISOString() }
    const disk = storage([fresh as never])
    const store = createOxDivisionMemberStore(disk)
    await expect(store.list()).resolves.toEqual([expect.objectContaining({ memberId: 'ox-fresh', status: 'working' })])
    expect(disk.rows()[0]).toMatchObject({ status: 'working' })
  })
})

/**
 * 小弟命名（用户 2026-12-11 定的规范）：姓＝角、名＝一个字、合计两字；由任务键确定性派生，
 * 不随机、不指向真人；同一时刻在用的成员不许撞名。
 */
describe('小弟命名：角字辈两字，由任务键确定性派生', () => {
  const task = (key: string) => ({ taskKey: key, name: key, duty: '补时刻' })

  it('同一 taskKey 两次 ensureTask → 同名；不同 taskKey → 不同名', async () => {
    const store = createOxDivisionMemberStore(storage())
    const first = await store.ensureTask(task('release-time:US.CPI.NSA.YOY'), t0)
    const again = await store.ensureTask(task('release-time:US.CPI.NSA.YOY'), t0 + hour)
    expect(again.name).toBe(first.name)
    const other = await store.ensureTask(task('consensus:US|US.CPI.SA.MOM|2026-10'), t0)
    expect(other.name).not.toBe(first.name)
  })

  it('名字恒为两字、末字恒为角、名单字取自固定字表', async () => {
    const store = createOxDivisionMemberStore(storage())
    const members = await Promise.all([
      store.ensureTask(task('a'), t0), store.ensureTask(task('b'), t0), store.ensureTask(task('c'), t0),
      store.ensureTask(task('d'), t0), store.ensureTask(task('e'), t0)
    ])
    for (const member of members) {
      expect([...member.name]).toHaveLength(2)
      // §4.5 的字序：单字在前、本相特征字「角」在后（铁角、弯角）。
      expect(member.name.endsWith('角')).toBe(true)
      expect(oxDivisionNameTable).toContain([...member.name][0])
      expect(member.name).not.toMatch(/[0-9|._-]/u)
    }
  })

  it('撞名顺延：占着基础名时换下一个字，顺序固定可复现', () => {
    const base = oxDivisionMemberNameOf('release-time:X')
    const taken = new Set([base])
    const next = oxDivisionMemberNameOf('release-time:X', taken)
    expect(next).not.toBe(base)
    expect([...next][1]).toBe('角')
    // 同一组输入再算一次，结果一样（不随机）。
    expect(oxDivisionMemberNameOf('release-time:X', taken)).toBe(next)
  })

  it('存量迁移：旧名字换成角字辈，id 与 taskKey 一字不动，再跑一次 0 改动', async () => {
    const legacy = [
      { memberId: 'ox-a', name: 'US.CORE_CPI.NSA.YOY', duty: '补release-time', status: 'idle',
        groupKey: 'ox-division', leadAgentId: 'zodiac-ox', createdAt: '2026-12-10T00:00:00.000Z',
        taskKey: 'US.CORE_CPI.NSA.YOY|补release-time', attempts: 1 },
      { memberId: 'ox-b', name: 'US|US.CPI.SA.MOM|2026-10', duty: '补consensus', status: 'working',
        groupKey: 'ox-division', leadAgentId: 'zodiac-ox', createdAt: '2026-12-10T00:00:00.000Z',
        taskKey: 'US|US.CPI.SA.MOM|2026-10|补consensus', attempts: 1 }
    ]
    const disk = storage(legacy as never)
    const first = await createOxDivisionMemberStore(disk).list()
    expect(first.map((member) => member.memberId)).toEqual(['ox-a', 'ox-b'])
    expect(first.map((member) => member.taskKey)).toEqual([
      'US.CORE_CPI.NSA.YOY|补release-time', 'US|US.CPI.SA.MOM|2026-10|补consensus'
    ])
    for (const member of first) expect([...member.name]).toHaveLength(2)
    expect(first[0]!.name).not.toBe(first[1]!.name)
    const afterFirst = JSON.stringify(disk.rows())
    // 再跑一次：名字已合规，不写盘、不改动。
    const second = await createOxDivisionMemberStore(disk).list()
    expect(second.map((member) => member.name)).toEqual(first.map((member) => member.name))
    expect(JSON.stringify(disk.rows())).toBe(afterFirst)
  })
})

/**
 * 保留名（2026-12-11）：丑牛名下两个固定角色占着「铁角」「弯角」，动态实例不许同名。
 * 存量里已有一条叫「铁角」的实例，迁移要给它换名，且 memberId/taskKey 不动、重复跑 0 改动。
 */
describe('保留名冲突：存量实例让名给固定角色', () => {
  const legacy = {
    memberId: 'ox-keep', name: '铁角', duty: '补official-source', status: 'idle',
    groupKey: 'ox-division', leadAgentId: 'zodiac-ox', createdAt: '2026-12-10T00:00:00.000Z',
    taskKey: 'official-source|US|US.MORTGAGE_RATE_15Y.NONE.RATE|2026-12-10|2026-12-10', attempts: 1
  }

  it('① 实例名＝保留名 → 迁移后不再冲突；② memberId/taskKey 不动；③ 再跑 0 改动', async () => {
    expect(oxDivisionReservedNames.has('铁角')).toBe(true)
    const disk = storage([legacy as never])
    const first = await createOxDivisionMemberStore(disk).list()
    expect(first).toHaveLength(1)
    expect(first[0]!.name).not.toBe('铁角')
    expect(oxDivisionReservedNames.has(first[0]!.name)).toBe(false)
    expect(first[0]!.name.endsWith('角')).toBe(true)
    expect(first[0]!.memberId).toBe('ox-keep')
    expect(first[0]!.taskKey).toBe(legacy.taskKey)
    const afterFirst = JSON.stringify(disk.rows())
    const second = await createOxDivisionMemberStore(disk).list()
    expect(second[0]!.name).toBe(first[0]!.name)
    expect(JSON.stringify(disk.rows())).toBe(afterFirst)
  })

  it('④ 动态字表产出的名字与保留名交集恒空', async () => {
    const reserved = [...oxDivisionReservedNames]
    for (const char of oxDivisionNameTable) {
      expect(reserved).not.toContain(`${char}角`)
    }
    // 新建的实例也不会撞保留名（撞名集合里先放了保留名）。
    const store = createOxDivisionMemberStore(storage())
    const member = await store.ensureTask({ taskKey: 'x', name: 'x', duty: 'y' }, t0)
    expect(oxDivisionReservedNames.has(member.name)).toBe(false)
  })
})
