import { DatabaseSync } from 'node:sqlite'

import { describe, expect, it } from 'vitest'

import { createTaskGroupRegistry } from './taskGroupRegistry'

/**
 * 任务群登记表（第 1 段）：建群那一刻写一行，供 10 分钟扫描用。
 * 红线：群名唯一、roomId 拿不到写 null 并记日志（不猜）、重复登记幂等。
 */
function registry(): ReturnType<typeof createTaskGroupRegistry> {
  return createTaskGroupRegistry(new DatabaseSync(':memory:'))
}

const members = [
  { name: '巳蛇 · 新闻编辑部', deliverable: '成稿' },
  { name: '白鳞 · 选题', deliverable: '选题' }
]

describe('任务群登记', () => {
  it('建群写一行：群名/roomId/成员表/建群时刻可读回', () => {
    const reg = registry()
    expect(reg.register({
      name: '巳蛇 · 写帖 · 六爻卖矿', createdAt: '2026-12-11T10:00:00.000Z',
      members, roomId: 'room-123', deadlineAt: '2026-12-11T12:00:00.000Z'
    })).toBe(true)
    const row = reg.get('巳蛇 · 写帖 · 六爻卖矿')!
    expect(row.roomId).toBe('room-123')
    expect(row.members).toEqual(members)
    expect(row.deadlineAt).toBe('2026-12-11T12:00:00.000Z')
    expect(row.status).toBe('registered')
  })

  it('同名只一行（幂等）：第二次登记不覆盖、不重复', () => {
    const reg = registry()
    reg.register({ name: 'g1', createdAt: '2026-12-11T10:00:00.000Z', members })
    expect(reg.register({ name: 'g1', createdAt: '2026-12-11T11:00:00.000Z', members, roomId: 'r2' })).toBe(false)
    expect(reg.list()).toHaveLength(1)
    expect(reg.get('g1')!.createdAt).toBe('2026-12-11T10:00:00.000Z')
  })

  it('roomId 拿不到 → 写 null 并记一行 task-group-room-unknown（不猜）', () => {
    const reg = registry()
    const logs: Array<{ event: string }> = []
    reg.register({ name: 'g2', createdAt: '2026-12-11T10:00:00.000Z', members, roomId: null, log: (event) => { logs.push({ event }) } })
    expect(reg.get('g2')!.roomId).toBeNull()
    expect(logs.map((entry) => entry.event)).toContain('task-group-room-unknown')
  })
})
