import { afterEach, describe, expect, it } from 'vitest'

import { forgetGroupTaskRoomsForTest, setGroupTaskRooms } from '@platform/ai/agent/capabilities/groupTask'
import type { HostRoomClient } from '@platform/ai/agent/capabilities/rooms'
import {
  postReviseRunnerOf,
  setPostReviseRunner
} from '@platform/ai/agent/capabilities/postGeneration'

import { registerPostAgentDirectory, weMediaRoleRows, wirePostRevise } from '@capabilities/we-media'
import { readHallLines, resetHallStreamForTests } from '@platform/agent-hall/runtime/hallStreamLog'

/**
 * 读群这条路（2026-12-15 真机 06:01）：审稿两行已经写进群，runner 却什么都没做——
 * 因为它走的是 `room-progress`，而那个口**只回还活着的 round**；round 一结束，回复就读不到了。
 *
 * 判据：
 * ① 有 `group-rows`（按 seq 增量读账本）时，round 结束了也读得到 → 判过 → 写第 N+1 版 → 交接祖师爷；
 * ② 只有 `room-progress`（老客户端）且 round 已散时，读到的是空 → 必须留下可诊断的等待日志，
 *    不能像真机那样「不报错、也不超时、什么都没发生」；
 * ③ 读账本失败要回落到 progress，并记下失败原因。
 */
registerPostAgentDirectory(weMediaRoleRows.map((role) => ({
  agentId: role.agentId, title: role.title, en: role.en, zh: role.zh, emoji: role.emoji
})))

const WORK_KEY = 'postgen:某群@2026-12-15T00:00:00.000Z'
const ROOM_ID = 'room-1'

const rowOf = (overrides: Record<string, unknown> = {}) => ({
  workKey: WORK_KEY,
  revision: 41,
  actorKey: 'zodiac-snake',
  eventKind: 'work',
  status: 'succeeded',
  occurredAt: '2026-12-15T00:00:00.000Z',
  recordedAt: '2026-12-15T00:00:00.000Z',
  titleKey: 'k',
  titleParams: {},
  detailRef: { roomId: ROOM_ID, groupName: '巳蛇 · 生成帖子 · 某新闻 04:47:12' },
  payload: {
    post: { title: '上一版标题', body: '上一版正文' },
    plan: { writer: '墨鳞 · 观点评论' }
  },
  ...overrides
})

const storeOf = () => {
  const appended: Array<Record<string, unknown>> = []
  return {
    appended,
    detail: () => ({ items: [rowOf()] }),
    appendWorkLog: (entry: Record<string, unknown>) => { appended.push(entry); return entry }
  }
}

const DRAFT = '今早 8:30 前还不动，9 点一到，这三只美股 ETF 永续的空头就要被硬生生扣一笔没有上限的钱！😱'
const REVIEW = '【审正文】\n结论：过\n理由：第 41 版原有的 3 处表情位置没有改动；新增的 2 处都在句号之后。'

const clientOf = (input: Readonly<{
  rowsSince?: boolean
  rows?: () => readonly { speaker: string; text: string; at: string; kind?: string }[]
  seq?: number
  progressRows?: readonly { name: string; text: string; time: string }[]
}>): HostRoomClient => ({
  createRoom: async () => ({ ok: false, reason: 'unused' }),
  updateRoom: async () => ({ ok: false, reason: 'unused' }),
  roomIdByName: async () => ({ ok: true, value: ROOM_ID }),
  postMessage: async () => ({ ok: true, value: null }),
  addMembers: async () => ({ ok: false, reason: 'unused' }),
  progress: async () => ({
    ok: true,
    value: [{
      callId: 'call-1',
      replies: input.progressRows ?? [],
      speaking: []
    }]
  }),
  readState: async () => ({
    ok: true,
    value: { rooms: [{ id: ROOM_ID, name: '巳蛇 · 生成帖子 · 某新闻 04:47:12', seq: input.seq ?? 86 }] }
  }),
  ...(input.rowsSince === false ? {} : {
    rowsSince: async () => ({ ok: true, value: { rows: input.rows?.() ?? [], open: false, active: false } })
  })
})

afterEach(() => {
  forgetGroupTaskRoomsForTest()
  setPostReviseRunner(undefined)
  resetHallStreamForTests()
})

describe('续单读群：账本优先，round 散了也读得到', () => {
  it('有 group-rows：写手【正文】+ 巳蛇两行「结论：过」→ 写第 42 版并交给祖师爷', async () => {
    const store = storeOf()
    const handed: Array<{ version: number; title: string; body: string }> = []
    const logs: Array<{ event: string; fields?: Record<string, unknown> }> = []
    let polls = 0
    setGroupTaskRooms(clientOf({
      seq: 86,
      rows: () => {
        polls += 1
        const rows = [{ speaker: '墨鳞 · 观点评论', text: `【正文】${DRAFT}`, at: '1797285668014' }]
        if (polls >= 2) rows.push({ speaker: '巳蛇 · 新闻编辑部', text: REVIEW, at: '1797285676653' })
        return rows
      }
    }))
    wirePostRevise({
      workLog: store as never,
      handoffRevision: async (payload: { version: number; title: string; body: string; workKey: string; roomName?: string }) => { handed.push(payload) },
      pollMs: 5,
      timeoutMs: 4_000,
      log: (level: 'info' | 'warn' | 'error', event: string, fields?: Record<string, unknown>) => { logs.push(fields === undefined ? { event } : { event, fields }) }
    } as never)
    const outcome = await postReviseRunnerOf()!({ workKey: WORK_KEY, feedback: '给我在文章里加点表情' })
    expect(outcome.ok).toBe(true)
    expect(store.appended).toHaveLength(1)
    expect(store.appended[0]!.revision).toBe(42)
    expect(handed).toEqual([{ version: 42, title: '上一版标题', body: DRAFT, workKey: WORK_KEY, roomName: '巳蛇 · 生成帖子 · 某新闻 04:47:12' }])
    // 走的是账本那条路，并且看得到读到了几行。
    expect(logs.some((entry) => entry.event === 'post-revise-read' && entry.fields?.source === 'rows')).toBe(true)
    const reviseLine = readHallLines().find((line) => line.text.includes('改稿：'))
    expect(reviseLine?.text).toBe('墨鳞 · 观点评论 · 改稿：上一版标题 新版已出')
    expect(reviseLine?.actorKey).toBe('publish-writer-molin')
  })

  it('runner 起来之后别的写者又写了一版：落版要带上那一版，不用启动时的快照（2026-12-15 真机）', async () => {
    const rows: Array<Record<string, unknown>> = [rowOf()]
    const appended: Array<Record<string, unknown>> = []
    const store = {
      detail: () => ({ items: [...rows].sort((left, right) => Number(left.revision) - Number(right.revision)) }),
      appendWorkLog: (entry: Record<string, unknown>) => { rows.push(entry); appended.push(entry); return entry }
    }
    let polls = 0
    let wroteForeign = false
    setGroupTaskRooms(clientOf({
      seq: 86,
      rows: () => {
        polls += 1
        if (!wroteForeign) {
          wroteForeign = true
          /**
           * 生成工作流还在写：它用自己内存里的 run 快照写了一版（这里用最小形状模拟），
           * 只带自己的字段，外加刚记下的频道。改前红：这一版在启动快照之后落库，
           * 改版写回时用旧快照重拼，就会把 `reviseChannel` 与工作流字段一起冲掉。
           */
          rows.push({
            ...rowOf({ revision: 42 }),
            payload: {
              post: { title: '工作流标题', body: '工作流正文' },
              steps: [{ name: '第 7 棒' }],
              reviseChannel: { conversationKey: 'conv-777' }
            }
          })
        }
        const out: Array<{ speaker: string; text: string; at: string }> = [
          { speaker: '墨鳞 · 观点评论', text: `【正文】${DRAFT}`, at: '1797285668014' }
        ]
        if (polls >= 2) out.push({ speaker: '巳蛇 · 新闻编辑部', text: REVIEW, at: '1797285676653' })
        return out
      }
    }))
    wirePostRevise({ workLog: store as never, pollMs: 5, timeoutMs: 4_000 })
    const outcome = await postReviseRunnerOf()!({ workKey: WORK_KEY, feedback: '加表情' })
    expect(outcome.ok, JSON.stringify(outcome)).toBe(true)
    const payload = (appended.at(-1)?.payload ?? {}) as Record<string, unknown>
    expect(payload.reviseChannel).toEqual({ conversationKey: 'conv-777' })
    expect(payload.steps).toEqual([{ name: '第 7 棒' }])
    expect(payload.revise).toMatchObject({ readerFeedback: '加表情' })
  })

  it('只有 room-progress（round 已散）→ 读到空也必须留可诊断的等待日志，不能无声停住', async () => {
    const store = storeOf()
    const logs: Array<{ event: string; fields?: Record<string, unknown> }> = []
    setGroupTaskRooms(clientOf({ rowsSince: false, progressRows: [] }))
    wirePostRevise({
      workLog: store as never,
      handoffRevision: async () => {},
      pollMs: 5,
      timeoutMs: 300,
      log: (level: 'info' | 'warn' | 'error', event: string, fields?: Record<string, unknown>) => { logs.push(fields === undefined ? { event } : { event, fields }) }
    } as never)
    const outcome = await postReviseRunnerOf()!({ workKey: WORK_KEY, feedback: '加表情' })
    expect(outcome.ok).toBe(false)
    expect(store.appended).toHaveLength(0)
    // 真机那次就是这样：没有任何日志。现在至少说清「一直在读、读到 0 行」。
    expect(logs.some((entry) => entry.event === 'post-revise-read' && entry.fields?.source === 'progress')).toBe(true)
    expect(logs.some((entry) => entry.event === 'post-revise-waiting' && entry.fields?.rows === 0)).toBe(true)
    expect(logs.some((entry) => entry.event === 'post-revise-timeout')).toBe(true)
  })

  it('账本口失败 → 回落 progress，并把原因记下来（不静默）', async () => {
    const store = storeOf()
    const handed: Array<{ version: number }> = []
    const logs: Array<{ event: string; fields?: Record<string, unknown> }> = []
    let polls = 0
    const client = clientOf({ progressRows: [] })
    setGroupTaskRooms({
      ...client,
      rowsSince: async () => ({ ok: false, reason: 'group-rows-http-500' }),
      progress: async () => {
        polls += 1
        return {
          ok: true,
          value: [{
            callId: 'call-1',
            replies: polls >= 2 ? [{ name: '巳蛇 · 新闻编辑部', text: REVIEW, time: '1797285676653' }] : [],
            speaking: []
          }]
        }
      }
    })
    wirePostRevise({
      workLog: store as never,
      handoffRevision: async (payload: { version: number; title: string; body: string; workKey: string; roomName?: string }) => { handed.push(payload) },
      pollMs: 5,
      timeoutMs: 4_000,
      log: (level: 'info' | 'warn' | 'error', event: string, fields?: Record<string, unknown>) => { logs.push(fields === undefined ? { event } : { event, fields }) }
    } as never)
    const outcome = await postReviseRunnerOf()!({ workKey: WORK_KEY, feedback: '加表情' })
    // 回落这条路也能把活干完。
    expect(outcome.ok).toBe(true)
    expect(handed).toHaveLength(1)
    expect(logs.some((entry) => entry.event === 'post-revise-rows-failed'
      && entry.fields?.reason === 'group-rows-http-500')).toBe(true)
  })
})
