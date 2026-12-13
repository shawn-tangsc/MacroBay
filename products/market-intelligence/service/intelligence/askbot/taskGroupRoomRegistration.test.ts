import { DatabaseSync } from 'node:sqlite'

import { describe, expect, it } from 'vitest'

import { createTaskGroupRegistry } from '../store/taskGroupRegistry'
import { registerTaskGroupWithRoomId } from './taskGroupRoomRegistration'

/**
 * 阶段 1 的守卫（2026-12-13）：建群成功后 **roomId 必须落库**。
 *
 * 1. 解析得到 id → 登记表 `room_id` 就是它；
 * 2. 解析不到 → 写 null 并记 `task-group-room-unknown`（既有口径），**不许拿群名当 id**；
 * 3. 已经有 id → 不再问宿主（避免每次登记都多一次读取）。
 */
const entry = (overrides: Partial<Parameters<ReturnType<typeof registerTaskGroupWithRoomId>>[0]> = {}) => ({
  name: '测试 · 二人接龙 · 12:00',
  createdAt: '2026-12-13T04:00:00.000Z',
  members: [{ name: '白鳞 · 选题', deliverable: '' }],
  roomId: null as string | null,
  ...overrides
})

function seeded() {
  const db = new DatabaseSync(':memory:')
  const logs: Array<{ event: string; fields?: Record<string, unknown> }> = []
  const registry = createTaskGroupRegistry(db)
  const log = (event: string, fields?: Record<string, unknown>) => { logs.push({ event, fields }) }
  const register = (input: Parameters<typeof registry.register>[0]) =>
    registry.register({ ...input, log })
  return { registry, register, log, logs }
}

const flush = async () => { await new Promise((resolve) => setTimeout(resolve, 0)) }

describe('任务群登记：roomId 落库', () => {
  it('解析到 roomId → 写进登记表，不记 unknown', async () => {
    const { registry, register, log, logs } = seeded()
    const asked: string[] = []
    const run = registerTaskGroupWithRoomId({
      register,
      log,
      resolveRoomId: async (name) => { asked.push(name); return 'room-42' }
    })
    run(entry())
    await flush()
    expect(registry.get('测试 · 二人接龙 · 12:00')?.roomId).toBe('room-42')
    expect(asked).toEqual(['测试 · 二人接龙 · 12:00'])
    expect(logs.map((row) => row.event)).not.toContain('task-group-room-unknown')
  })

  it('解析不到 → 写 null 并记 task-group-room-unknown，绝不拿群名当 id', async () => {
    const { registry, register, log, logs } = seeded()
    const run = registerTaskGroupWithRoomId({ register, log, resolveRoomId: async () => undefined })
    run(entry())
    await flush()
    const row = registry.get('测试 · 二人接龙 · 12:00')
    expect(row?.roomId).toBeNull()
    expect(row?.roomId).not.toBe('测试 · 二人接龙 · 12:00')
    expect(logs.map((log) => log.event)).toContain('task-group-room-unknown')
  })

  it('已经有 roomId → 不再问宿主', async () => {
    const { registry, register } = seeded()
    let calls = 0
    const run = registerTaskGroupWithRoomId({
      register,
      resolveRoomId: async () => { calls += 1; return 'room-9' }
    })
    run(entry({ roomId: 'room-7' }))
    await flush()
    expect(registry.get('测试 · 二人接龙 · 12:00')?.roomId).toBe('room-7')
    expect(calls).toBe(0)
  })

  it('解析抛错 → 仍登记（roomId null），记一行 resolve-failed，不吞成成功', async () => {
    const { registry, register, log, logs } = seeded()
    const run = registerTaskGroupWithRoomId({
      register,
      log,
      resolveRoomId: async () => { throw new Error('host-down') }
    })
    run(entry())
    await flush()
    expect(registry.get('测试 · 二人接龙 · 12:00')?.roomId).toBeNull()
    expect(logs.map((log) => log.event)).toEqual(expect.arrayContaining(['task-group-room-resolve-failed', 'task-group-room-unknown']))
  })
})
