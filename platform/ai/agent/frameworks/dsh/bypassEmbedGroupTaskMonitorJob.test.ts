import { describe, expect, it } from 'vitest'

import { CHIEF_NAME } from '@platform/ai/agent/roles/platformRoleNames.ts'
import type { GroupTaskMonitor, GroupTaskMonitorMessage } from './bypassEmbedGroupTaskMonitor.ts'
import {
  groupTaskMonitorJobId,
  registerGroupTaskMonitorJob,
  setGroupTaskMonitorJobEnabled,
  sweepGroupTaskMonitor,
  type GroupTaskMonitorJobDeps,
  type GroupTaskMonitorJobRecord
} from './bypassEmbedGroupTaskMonitorJob.ts'

/**
 * 常驻兜底监看的守卫（用户 2026-12-14）：进程内循环不跑（等于应用刚重开）时，
 * 这个 job 必须自己扫到还在跑的单、按事实升级、按上限收口，并把状态写回记录。
 */
const MIN = 60_000
const START = Date.UTC(2026, 11, 14, 7, 0, 0)
const iso = (minutes: number): string => new Date(START + minutes * MIN).toISOString()

const recordOf = (monitor?: GroupTaskMonitor): GroupTaskMonitorJobRecord => ({
  workKey: 'postgen:巳蛇 · 新闻编辑部 · 生成帖子 15:41:50@2026-12-14T07:41:50.000Z',
  roomId: 'room-1',
  roomName: '巳蛇 · 新闻编辑部 · 生成帖子 15:41:50',
  summary: '进行中',
  ...(monitor === undefined ? {} : { monitor })
})

const messageOf = (minutes: number, speaker: string, textLength = 80): GroupTaskMonitorMessage => ({
  at: iso(minutes), speaker, textLength, deliveryMarked: false
})

const harness = (input: Readonly<{
  record: GroupTaskMonitorJobRecord
  messages?: readonly GroupTaskMonitorMessage[]
  speaking?: readonly string[]
  roomUnavailable?: boolean
  now: number
  /** 宿主拒绝升级消息（2026-12-14 真机：失败也照样 +1，账面写着已升级）。 */
  postFails?: string
}>) => {
  const written: GroupTaskMonitor[] = []
  const posts: string[] = []
  const closed: string[] = []
  const logs: Array<{ event: string; fields?: Record<string, unknown> }> = []
  const deps: GroupTaskMonitorJobDeps = {
    listRunning: () => [input.record],
    readRoom: async () => (input.roomUnavailable === true
      ? null
      : { messages: input.messages ?? [], speaking: input.speaking ?? [], statusRows: 0 }),
    postMessage: async ({ text }) => {
      posts.push(text)
      return input.postFails === undefined ? { ok: true } : { ok: false, reason: input.postFails }
    },
    writeMonitor: ({ monitor }) => { written.push(monitor) },
    closeFailed: ({ detail }) => { closed.push(detail) },
    now: () => input.now,
    log: (event, fields) => logs.push({ event, ...(fields === undefined ? {} : { fields }) })
  }
  return { deps, written, posts, closed, logs }
}

describe('应用重开：进程内没有循环，job 自己扫到还在跑的单', () => {
  it('① 15:41 那单的形状：交了稿之后 12 分钟没动静、没人写 → 扫一轮就进群唤醒主理人（只说事实）', async () => {
    const { deps, posts, written } = harness({
      record: recordOf({ state: 'stalled', reason: '', lastProgressAt: iso(0), lastCheckedAt: iso(0), lastSpeaker: '墨鳞 · 观点评论', escalationCount: 0, lastEscalatedAt: null }),
      // 最后一次真消息就是那笔交付（12 分钟前）；之后没人说话、也没人在写。
      messages: [messageOf(0, '墨鳞 · 观点评论')],
      now: START + 12 * MIN
    })
    const result = await sweepGroupTaskMonitor(deps)
    expect(result.escalated).toBe(1)
    expect(posts[0]).toContain(`@${CHIEF_NAME}`)
    expect(posts[0]).toContain('墨鳞 · 观点评论')
    for (const forbidden of ['在等', '第 1 棒', '该你了', '没交']) expect(posts[0]).not.toContain(forbidden)
    // 状态落库：升级计数与时刻都写回那一版记录。
    expect(written.at(-1)?.state).toBe('stalled')
    expect(written.at(-1)?.escalationCount).toBe(1)
    expect(written.at(-1)?.lastEscalatedAt).toBe(new Date(START + 12 * MIN).toISOString())
  })

  it('② 扫一轮后记录里就有 lastCheckedAt / lastProgressAt / escalationCount', async () => {
    const { deps, written } = harness({
      record: recordOf(),
      messages: [messageOf(0, '墨鳞 · 观点评论')],
      now: START + 2 * MIN
    })
    await sweepGroupTaskMonitor(deps)
    const monitor = written.at(-1)
    expect(monitor?.lastCheckedAt).toBe(new Date(START + 2 * MIN).toISOString())
    expect(monitor?.lastProgressAt.length).toBeGreaterThan(0)
    expect(typeof monitor?.escalationCount).toBe('number')
  })

  it('③ 同一时间窗内不重复升级（升级计数只 +1）', async () => {
    const first = harness({
      record: recordOf({ state: 'active', reason: '', lastProgressAt: iso(0), lastCheckedAt: iso(0), lastSpeaker: '墨鳞 · 观点评论', escalationCount: 0, lastEscalatedAt: null }),
      messages: [messageOf(0, '墨鳞 · 观点评论')],
      now: START + 12 * MIN
    })
    await sweepGroupTaskMonitor(first.deps)
    expect(first.posts).toHaveLength(1)
    const after = first.written.at(-1)!
    // 第二轮：把上一轮写回的 monitor 当记录状态（跨进程重开就是这个形状）。
    const second = harness({
      record: recordOf(after),
      messages: [messageOf(0, '墨鳞 · 观点评论')],
      now: START + 13 * MIN
    })
    await sweepGroupTaskMonitor(second.deps)
    expect(second.posts).toHaveLength(0)
    expect(second.written.at(-1)?.escalationCount).toBe(1)
  })

  /**
   * 用户 2026-12-14：「看门狗不要有时长限制」——一单跑三小时、只要还有进展就一直等；
   * 监看 job 不再按总时长收口（判停交给群里的看门狗循环）。
   */
  it('④ 61 分钟没进展也不按总时长收口：只照常扫、照常升级', async () => {
    const { deps, closed, written } = harness({
      record: recordOf({ state: 'stalled', reason: '', lastProgressAt: iso(0), lastCheckedAt: iso(0), lastSpeaker: '墨鳞 · 观点评论', escalationCount: 2, lastEscalatedAt: iso(30) }),
      messages: [messageOf(0, '墨鳞 · 观点评论')],
      now: START + 61 * MIN
    })
    const result = await sweepGroupTaskMonitor(deps)
    expect(result.closed).toBe(0)
    expect(closed).toHaveLength(0)
    // 仍然在扫：要写回状态（不因时长放弃这一单）。
    expect(written.length).toBeGreaterThan(0)
  })


  it('⑤ 群里每 2 分钟有人说话、但没人交付：不再算 active —— 判停并升级', async () => {
    // 2026-12-15 真机形状：单子 15 项全缺、群里一直在解释，job 却因「有新消息」一直判 active，从不升级。
    const chatter = (minutes: number) => [
      { at: iso(minutes), speaker: '墨鳞 · 观点评论', textLength: 300, deliveryMarked: false },
      { at: iso(minutes + 1), speaker: '巳蛇 · 新闻编辑部', textLength: 300, deliveryMarked: false }
    ]
    const { deps, posts } = harness({
      record: recordOf({ state: 'active', reason: '', lastProgressAt: iso(0), lastCheckedAt: iso(0), lastSpeaker: '巳蛇 · 新闻编辑部', escalationCount: 0, lastEscalatedAt: null }),
      messages: [...chatter(1), ...chatter(3), ...chatter(5), ...chatter(7)],
      now: START + 11 * MIN
    })
    const result = await sweepGroupTaskMonitor(deps)
    expect(result.escalated).toBe(1)
    expect(posts[0]).toContain(`@${CHIEF_NAME}`)
  })

  it('读不到群 ＝ 拿不到，不是断流：跳过、不催、不收口、不改状态', async () => {
    const { deps, posts, written, closed } = harness({ record: recordOf(), roomUnavailable: true, now: START + 61 * MIN })
    const result = await sweepGroupTaskMonitor(deps)
    expect(result.skipped).toBe(1)
    expect(posts).toHaveLength(0)
    expect(written).toHaveLength(0)
    expect(closed).toHaveLength(0)
  })

  /**
   * 2026-12-14 真机：20:21 那单 `monitor.escalationCount=3`、`lastEscalatedAt` 也有值，
   * 群里却没有一条升级消息——失败也照样 +1，账面写着「已升级」，实际什么都没发生。
   */
  it('① 升级消息没发出去：计数不加、写下失败原因、日志带 reason', async () => {
    const { deps, written, logs } = harness({
      // 已有 monitor（上一轮扫过的结果）：最后一次进展在 0 分钟，现在 12 分钟没动静。
      record: recordOf({ state: 'stalled', reason: '', lastProgressAt: iso(0), lastCheckedAt: iso(0), lastSpeaker: '墨鳞 · 观点评论', escalationCount: 0, lastEscalatedAt: null }),
      messages: [messageOf(0, '墨鳞 · 观点评论')],
      now: START + 12 * MIN,
      postFails: 'send-refused: bot/refused · This group chat is paused'
    })
    const result = await sweepGroupTaskMonitor(deps)
    expect(result.escalated).toBe(0)
    const latest = written.at(-1)
    expect(latest?.escalationCount).toBe(0)
    expect(latest?.lastEscalatedAt).toBeNull()
    expect(latest?.lastEscalationError).toContain('send-refused')
    const escalatedLog = logs.find((entry) => entry.event === 'group-task-escalated')
    expect(escalatedLog?.fields?.ok).toBe(false)
    expect(String(escalatedLog?.fields?.reason)).toContain('send-refused')
  })

  it('② 发出去才算升级：计数 +1、时刻更新、错误清空', async () => {
    const { deps, written } = harness({
      record: recordOf({ state: 'stalled', reason: '', lastProgressAt: iso(0), lastCheckedAt: iso(0), lastSpeaker: '墨鳞 · 观点评论', escalationCount: 0, lastEscalatedAt: null }),
      messages: [messageOf(0, '墨鳞 · 观点评论')],
      now: START + 12 * MIN
    })
    await sweepGroupTaskMonitor(deps)
    const latest = written.at(-1)
    expect(latest?.escalationCount).toBe(1)
    expect(latest?.lastEscalatedAt).toBe(new Date(START + 12 * MIN).toISOString())
    expect(latest?.lastEscalationError).toBeNull()
  })

  it('③ job 的 deps 里有 log：每扫一轮至少一行结论日志', async () => {
    const { deps, logs } = harness({ record: recordOf(), messages: [messageOf(0, '墨鳞 · 观点评论')], now: START + 2 * MIN })
    await sweepGroupTaskMonitor(deps)
    expect(logs.some((entry) => entry.event === 'group-task-monitor-swept')).toBe(true)
  })
})

describe('开关：跟模块启用状态走，不留常驻空转', () => {
  const fakeRuntime = () => {
    const schedules = new Map<string, unknown>()
    const handlers = new Set<string>()
    return {
      runtime: {
        registerHandler: (id: string, _handler: unknown) => { handlers.add(id) },
        setSchedule: (definition: { id: string }) => { schedules.set(definition.id, definition) },
        removeSchedule: (id: string) => { schedules.delete(id) }
      },
      ids: () => [...schedules.keys()],
      handlers
    }
  }

  it('⑤ 启用即注册、停用即移除，且登记了同一个 handler', () => {
    const fake = fakeRuntime()
    const { deps } = harness({ record: recordOf(), now: START })
    registerGroupTaskMonitorJob(fake.runtime, deps)
    expect(fake.ids()).toContain(groupTaskMonitorJobId)
    expect(fake.handlers.has(groupTaskMonitorJobId)).toBe(true)
    setGroupTaskMonitorJobEnabled(fake.runtime, false)
    expect(fake.ids()).not.toContain(groupTaskMonitorJobId)
    setGroupTaskMonitorJobEnabled(fake.runtime, true)
    expect(fake.ids()).toContain(groupTaskMonitorJobId)
  })
})
