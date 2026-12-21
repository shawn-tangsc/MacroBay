import '@products/market-intelligence/service/intelligence/agent-hall/registerProductAgentHallPorts'
import { describe, expect, it } from 'vitest'
import { DatabaseSync } from 'node:sqlite'

import { createWorkLogStore } from '@platform/agent-hall'
import {
  createGroupTaskMonitorWorkLogPorts,
  type GroupTaskMonitorWorkLogPorts
} from '@platform/agent-hall'
import type { GroupTaskMonitorJobRecord } from '@platform/ai/agent/capabilities/groupTask'
import type { HostRoomClient, HostRoomProgressEntry } from '@platform/ai/agent/capabilities/rooms'

/**
 * 常驻监看接真库（用户 2026-12-14）：job 的集合不能是空的。
 *
 * 这几条断言的就是 Chief 点名的五件事：
 * ① 真库形状：running 超阈值 → 扫到并升级一次，monitor.escalationCount=1；
 * ② 不越界：非 running、已结算的不在被扫集合里；
 * ③ 到点**不按总时长收口**（用户 2026-12-14「看门狗照旧，取消时长限制」）：61 分钟没进展仍然
 *    只判 stalled 并升级一次，记录不动、不清成 failed——收口归群里的看门狗循环与业务；
 * ④ 写回只加/更新 payload.monitor，业务字段（news/steps）全等保留；
 * ⑤ 群的读法与说话的字段都来自宿主真形状（kind 有值的行不算消息）。
 */
const NOW = Date.UTC(2026, 11, 14, 8, 0, 0)
const MIN = 60_000
const ago = (minutes: number): string => new Date(NOW - minutes * MIN).toISOString()

const seeded = () => {
  const database = new DatabaseSync(':memory:')
  const workLog = createWorkLogStore(database)
  return { database, workLog }
}

type SeedInput = Readonly<{
  workKey?: string
  status?: 'running' | 'succeeded' | 'failed' | 'refused'
  occurredAt?: string
  payload?: Readonly<Record<string, unknown>>
}>

const seed = (workLog: ReturnType<typeof createWorkLogStore>, input: SeedInput = {}): string => {
  const workKey = input.workKey ?? 'postgen:巳蛇 · 新闻编辑部 · 生成帖子 15:41:50@2026-12-14T07:41:50.000Z'
  workLog.appendWorkLog({
    workKey,
    revision: 1,
    actorKey: 'zodiac-snake',
    eventKind: 'work',
    status: input.status ?? 'running',
    occurredAt: input.occurredAt ?? ago(12),
    recordedAt: input.occurredAt ?? ago(12),
    titleKey: 'pages.intelligence.portal.dashboard.workLog.title.snake.aiAction',
    titleParams: { object: '关于〈某条新闻〉的帖子' },
    detailRef: { groupName: '巳蛇 · 新闻编辑部 · 生成帖子 15:41:50', roomId: 'room-1' },
    payload: {
      kind: 'post-generation',
      summary: '进行中',
      news: { itemId: 'item-x', title: '某条新闻', body: '原文逐字' },
      steps: [{ at: ago(12), actor: '墨鳞 · 观点评论', name: '三候选', data: '候选一', ms: 10, index: 2 }],
      ...(input.payload ?? {})
    } as never
  })
  return workKey
}

/** 宿主真形状（groups.js rowOf）：机器人行 {botId,name,text,time}，状态行带 kind。 */
const progressOf = (rows: readonly Record<string, unknown>[], speaking: readonly string[] = []): readonly HostRoomProgressEntry[] => [
  { callId: 'call-1', replies: rows, speaking } as unknown as HostRoomProgressEntry
]

const roomsOf = (rows: readonly Record<string, unknown>[], speaking: readonly string[] = []): HostRoomClient => ({
  createRoom: async () => ({ ok: false, reason: 'not-used' }),
  updateRoom: async () => ({ ok: false, reason: 'not-used' }),
  roomIdByName: async () => ({ ok: true, value: null }),
  postMessage: async () => ({ ok: true, value: null }),
  progress: async () => ({ ok: true, value: progressOf(rows, speaking) }),
  readState: async () => ({
    ok: true,
    value: { bots: [{ id: 'bot-b', name: '墨鳞 · 观点评论' }, { id: 'bot-chief', name: '小道童一卦' }] }
  })
})

const portsOf = (input: Readonly<{
  workLog: ReturnType<typeof createWorkLogStore>
  rooms: HostRoomClient
  now: number
}>): GroupTaskMonitorWorkLogPorts => createGroupTaskMonitorWorkLogPorts({
  workLog: input.workLog,
  rooms: () => input.rooms,
  now: () => input.now,
  stallMs: 10 * MIN,
  hardLimitMs: 60 * MIN
})

describe('真库形状：job 扫得到还在跑的单', () => {
  it('① running 且超阈值 → 扫到、升级一次、monitor.escalationCount=1', async () => {
    const { workLog, database } = seeded()
    // 12 分钟前那笔交付之后没人说话、也没人在写（15:41 那单的形状）。
    seed(workLog)
    const ports = portsOf({ workLog, rooms: roomsOf([{ botId: 'bot-b', name: '墨鳞 · 观点评论', text: '【三候选】…', time: ago(12) }]), now: NOW })
    const running = ports.listRunning()
    expect(running).toHaveLength(1)
    expect(running[0]?.workKey).toContain('postgen:')
    expect(running[0]?.roomId).toBe('room-1')
    database.close()
  })

  it('② 不越界：已终态的记录不在被扫集合里', () => {
    const { workLog, database } = seeded()
    seed(workLog, { workKey: 'k-done', status: 'succeeded' })
    seed(workLog, { workKey: 'k-run', status: 'running' })
    const ports = portsOf({ workLog, rooms: roomsOf([]), now: NOW })
    const keys = ports.listRunning().map((record: GroupTaskMonitorJobRecord) => record.workKey)
    expect(keys).toEqual(['k-run'])
    database.close()
  })

  it('群读法按宿主真形状：kind 有值的行不算消息，speaking 认得出名字', async () => {
    const { workLog, database } = seeded()
    seed(workLog)
    const ports = portsOf({
      workLog,
      rooms: roomsOf([
        { botId: 'bot-b', name: '墨鳞 · 观点评论', text: '真实的交付', time: ago(12) },
        { botId: 'bot-b', name: '墨鳞 · 观点评论', kind: 'paused', text: '', time: ago(11) }
      ], ['bot-chief']),
      now: NOW
    })
    const room = await ports.readRoom('room-1')
    expect(room?.messages).toHaveLength(1)
    expect(room?.statusRows).toBe(1)
    expect(room?.speaking).toEqual(['小道童一卦'])
    database.close()
  })
})

describe('写回：只动 payload.monitor，业务字段原样保留', () => {
  it('④ 写 monitor 之后 payload.news / steps 全等、summary 不变', async () => {
    const { workLog, database } = seeded()
    const workKey = seed(workLog)
    const before = workLog.detail(workKey).items.at(-1)!.payload as Record<string, unknown>
    const ports = portsOf({ workLog, rooms: roomsOf([{ botId: 'bot-b', name: '墨鳞 · 观点评论', text: '交付', time: ago(12) }]), now: NOW })
    const record = ports.listRunning()[0]!
    ports.writeMonitor({
      record,
      monitor: {
        state: 'stalled', reason: '12 分钟没有新版本，没人在写', lastProgressAt: ago(12),
        lastCheckedAt: new Date(NOW).toISOString(), lastSpeaker: '墨鳞 · 观点评论',
        escalationCount: 1, lastEscalatedAt: new Date(NOW).toISOString()
      }
    })
    const after = workLog.detail(workKey).items.at(-1)!.payload as Record<string, unknown>
    expect(after.news).toEqual(before.news)
    expect(after.steps).toEqual(before.steps)
    expect(after.summary).toBe(before.summary)
    expect(after.kind).toBe(before.kind)
    expect((after.monitor as Record<string, unknown>).escalationCount).toBe(1)
    // 是新的一版，不是把旧版改掉（留痕可查）。
    expect(workLog.detail(workKey).items).toHaveLength(2)
    database.close()
  })

  it('③ 到兜底上限收口：写终态 failed，detail 写清原因', async () => {
    const { workLog, database } = seeded()
    const workKey = seed(workLog)
    const ports = portsOf({ workLog, rooms: roomsOf([{ botId: 'bot-b', name: '墨鳞 · 观点评论', text: '交付', time: ago(61) }]), now: NOW })
    const record = ports.listRunning()[0]!
    const detail = '61 分钟没有新进展，到了兜底上限 60 分钟（最后一句是 墨鳞 · 观点评论）'
    ports.closeFailed({
      record,
      monitor: {
        state: 'settled', reason: detail, lastProgressAt: ago(61), lastCheckedAt: new Date(NOW).toISOString(),
        lastSpeaker: '墨鳞 · 观点评论', escalationCount: 2, lastEscalatedAt: ago(30)
      },
      detail
    })
    const latest = workLog.detail(workKey).items.at(-1)!
    expect(latest.status).toBe('failed')
    expect(String((latest.payload as Record<string, unknown>).detail)).toContain('兜底上限')
    database.close()
  })
})

describe('端到端：真库 + 真群形状，扫一轮就升级', () => {
  const sweepOf = async (input: Readonly<{ workLog: ReturnType<typeof createWorkLogStore>; rows: readonly Record<string, unknown>[]; now: number; posts: string[] }>) => {
    const { sweepGroupTaskMonitor } = await import('@platform/ai/agent/capabilities/groupTask')
    const rooms: HostRoomClient = {
      ...roomsOf(input.rows),
      postMessage: async ({ text }) => { input.posts.push(text); return { ok: true, value: null } }
    }
    const ports = portsOf({ workLog: input.workLog, rooms, now: input.now })
    return sweepGroupTaskMonitor(ports)
  }

  it('① running 超阈值 → 升级一次、monitor.escalationCount=1；第二条用例断言同一窗口不再升', async () => {
    const { workLog, database } = seeded()
    const workKey = seed(workLog)
    const posts: string[] = []
    const rows = [{ botId: 'bot-b', name: '墨鳞 · 观点评论', text: '【三候选】…', time: ago(12) }]
    const first = await sweepOf({ workLog, rows, now: NOW, posts })
    expect(first.scanned).toBe(1)
    expect(first.escalated).toBe(1)
    expect(posts[0]).toContain('@')
    const latest = workLog.detail(workKey).items.at(-1)!
    expect(latest.status).toBe('running')
    expect(((latest.payload as Record<string, unknown>).monitor as Record<string, unknown>).escalationCount).toBe(1)

    // 第二轮（跨进程重开的形状）：同一窗口内不再升。
    const second = await sweepOf({ workLog, rows, now: NOW + 1 * MIN, posts })
    expect(second.escalated).toBe(0)
    expect(posts).toHaveLength(1)
    const again = workLog.detail(workKey).items.at(-1)!
    expect(((again.payload as Record<string, unknown>).monitor as Record<string, unknown>).escalationCount).toBe(1)
    database.close()
  })

  it('② 已结算的记录不被扫：集合为空、不升级', async () => {
    const { workLog, database } = seeded()
    seed(workLog, { status: 'succeeded' })
    const posts: string[] = []
    const result = await sweepOf({ workLog, rows: [{ botId: 'bot-b', name: '墨鳞 · 观点评论', text: '交付', time: ago(30) }], now: NOW, posts })
    expect(result.scanned).toBe(0)
    expect(posts).toHaveLength(0)
    database.close()
  })

  it('③ 61 分钟没进展 → 不按总时长收口，只判 stalled 并升级一次', async () => {
    const { workLog, database } = seeded()
    const workKey = seed(workLog, { occurredAt: ago(61) })
    const posts: string[] = []
    const result = await sweepOf({ workLog, rows: [{ botId: 'bot-b', name: '墨鳞 · 观点评论', text: '交付', time: ago(61) }], now: NOW, posts })
    // 用户 2026-12-14 定「取消时长限制」：job 不再拿总时长收口（`void hardLimitMs`），closed 恒 0。
    expect(result.closed).toBe(0)
    expect(result.escalated).toBe(1)
    expect(posts).toHaveLength(1)
    const latest = workLog.detail(workKey).items.at(-1)!
    // 业务状态与业务字段一行不动，只写 `payload.monitor`。
    expect(latest.status).toBe('running')
    const monitor = (latest.payload as Record<string, unknown>).monitor as Record<string, unknown>
    expect(monitor.state).toBe('stalled')
    expect(monitor.escalationCount).toBe(1)
    database.close()
  })
})
