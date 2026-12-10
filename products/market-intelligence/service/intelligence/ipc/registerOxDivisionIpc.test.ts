import { describe, expect, it } from 'vitest'

import { OX_DIVISION_IPC_METHODS, OX_DIVISION_PRODUCT_ID } from '../../../contracts/oxDivisionIpc'
import type { OxDivisionMember } from '../../../contracts/oxDivision'
import { createOxDivisionMemberStore } from '../macro-calendar/oxDivisionMemberStore'
import { registerOxDivisionIpc } from './registerOxDivisionIpc'

/**
 * 「丑牛事业部」只读 IPC（Chief 2026-12-10 判据①②③）：
 * ① 2 个在用小弟弟 + 1 个归档 → IPC 返回 3 条（在 IPC 层过滤归档即红）；
 * ② 读失败 → unavailable 带原因，不是空数组（合并即红）；
 * ③ 只读：只登记 members 这一个方法（多登记写方法即红）。
 */
const t0 = Date.parse('2026-12-10T00:00:00.000Z')
const day = 24 * 60 * 60 * 1_000

type Registered = Readonly<{ productId: string; method: string; handler: (payload?: unknown) => Promise<unknown> }>

function capture(): { register: (productId: string, method: string, handler: Registered['handler']) => void
  calls: Registered[] } {
  const calls: Registered[] = []
  return {
    calls,
    register: (productId, method, handler) => { calls.push({ productId, method, handler }) }
  }
}

function storage(initial: readonly OxDivisionMember[] = []) {
  let rows = initial
  return { readAll: async () => rows, writeAll: async (next: readonly OxDivisionMember[]) => { rows = next } }
}

/** 2 个在用 + 1 个归档（归档之后又对 a、b 重新派活，c 留归档）。 */
async function seededStore() {
  const store = createOxDivisionMemberStore(storage())
  for (const key of ['a', 'b', 'c']) {
    await store.ensureTask({ taskKey: key, name: `小弟 ${key}`, duty: '补时刻' }, t0)
  }
  await store.archiveStale(t0 + 31 * day)
  await store.ensureTask({ taskKey: 'a', name: '小弟 a', duty: '补时刻' }, t0 + 32 * day)
  await store.ensureTask({ taskKey: 'b', name: '小弟 b', duty: '补时刻' }, t0 + 32 * day)
  return store
}

describe('丑牛事业部只读 IPC', () => {
  it('① 在用的与归档的都返回：主进程 2 + 1，渲染层才有得折叠', async () => {
    const store = await seededStore()
    const board = capture()
    registerOxDivisionIpc(board.register as never, store)
    const result = await board.calls[0]!.handler() as { state: string; members: readonly OxDivisionMember[] }
    expect(result.state).toBe('available')
    expect(result.members).toHaveLength(3)
    expect(result.members.filter((member) => member.status === 'archived')).toHaveLength(1)
    // 归档的不是「删了」：它带着归档时间一起回来。
    expect(result.members.find((member) => member.status === 'archived')?.archivedAt).toBeDefined()
  })

  it('② 读失败回 unavailable（带原因），不回空数组', async () => {
    const board = capture()
    registerOxDivisionIpc(board.register as never, { list: async () => { throw new Error('disk-unreadable') } })
    const result = await board.calls[0]!.handler()
    expect(result).toEqual({ state: 'unavailable', reasonCode: 'ox-division-members-unreadable' })
  })

  it('③ 只读：只登记 members 一个方法，写入口根本没交进来', async () => {
    const store = await seededStore()
    const board = capture()
    registerOxDivisionIpc(board.register as never, store)
    expect(board.calls.map((call) => call.productId)).toEqual([OX_DIVISION_PRODUCT_ID])
    expect(board.calls.map((call) => call.method)).toEqual([OX_DIVISION_IPC_METHODS.members])
  })
})
