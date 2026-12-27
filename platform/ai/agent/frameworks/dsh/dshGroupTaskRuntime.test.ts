import { describe, expect, it } from 'vitest'

import { CHIEF_NAME } from '@platform/ai/agent/roles/platformRoleNames.ts'
import { noticeOf } from './dshGroupTaskMembers.ts'
import {
  runGroupTask,
  type GroupTaskLedger,
  type GroupTaskRecordRevision,
  type GroupTaskRun,
  type GroupTaskWorkflow
} from './dshGroupTaskRuntime.ts'
import type { HostRoomClient } from './dshHostRooms.ts'
import type { GroupTaskFinish } from './dshGroupTaskRuntime.ts'
import {
  forgetGroupTaskSubmissionsForTest,
  groupTaskRejectionOf,
  runningGroupTaskOrders,
  submitGroupTaskDelivery
} from './dshGroupTaskSubmissions.ts'
import { replayStepsOf } from './dshGroupTaskReplay.ts'
import { createSubmitDeliveryTool, setSubmitDeliveryPorts } from '@platform/desktop/main/mcp/tools/submitDeliveryTool'
import { createReportFinishedTool, REPORT_FINISHED_REDO_PENDING } from '@platform/desktop/main/mcp/tools/reportFinishedTool'
import { forgetReportedFinishesForTest, reportGroupTaskFinished, reportedFinishOf } from '@platform/ai/agent/capabilities/postGeneration'

/**
 * 群任务运行时的守卫（2026-12-13）：
 * 1. 开场只点主事人，公告写清「谁交什么」；
 * 2. 等不到就按「平台再点一次 → 兜底催两轮 → 收口报卡在谁」收口（**删掉看门狗这段，用例 2 必红**）；
 * 3. 一条主记录、revision 递增：开跑一版 running、收口一版终态；建群就没成时只写一版失败；
 * 4. 推送只按 `push` 决定叫不叫 notify。
 */
const lead = { id: 'bot-a', name: '卯兔 · 日报社' }
const second = { id: 'bot-b', name: '酉鸡 · 开盘钟楼' }

const workflow: GroupTaskWorkflow = {
  workKeyPrefix: 'selftest',
  name: '小道童 · 测试群能力 · 二人接龙',
  lead,
  members: [lead, second],
  goal: '请交一个数据，然后交给下一位',
  each: { [lead.name]: '一个数据', [second.name]: '一个数据' },
  deadlineMs: 300,
  // 通用静默上限（用例注入小值；生产 10 分钟）。
  stallMs: 400,
  // 旧用例验「静默到兜底上限」的措辞，兜底压到 20 分钟自动失败阈值以内（§9.42 另有专测）。
  hardLimitMs: 10 * 60_000
}

const ledger: GroupTaskLedger = {
  actorKeyOf: () => 'chief',
  objectOf: (run) => run.roomName,
  stepsOf: (run) => run.steps,
  finalOf: (run) => (run.ok
    ? { status: 'succeeded' as const, summary: '通过' }
    : { status: 'failed' as const, summary: `卡在 ${run.stuckAt?.who ?? '未知'}` })
}

const makeRooms = (options: Readonly<{
  replies: (poll: number) => number
  /** 返回这行是谁说的：给 botId（与 workflow 成员 id 对得上）。 */
  speaker?: (index: number) => string
  rows?: (poll: number) => readonly unknown[]
  /** 宿主每次 room-progress 报的「谁正在写」（2026-12-13：这个信号以前没用上）。 */
  speaking?: (poll: number) => readonly string[]
  failCreate?: boolean
  bots?: readonly Readonly<{ id: string; name: string }>[]
}>) => {
  let polls = 0
  const posts: string[] = []
  const created: string[][] = []
  const roomNames: string[] = []
  const notices: string[] = []
  const client: HostRoomClient = {
    createRoom: async (input) => {
      created.push([...input.members])
      roomNames.push(input.name)
      return options.failCreate === true
        ? { ok: false, reason: 'create-room-refused: bot/invalid' }
        : { ok: true, value: { roomId: 'room-1', name: input.name } }
    },
    updateRoom: async (input) => {
      notices.push(input.notice ?? '')
      return { ok: true, value: { roomId: input.roomId, name: 'x', notice: input.notice ?? '' } }
    },
    postMessage: async ({ text }) => { posts.push(text); return { ok: true, value: null } },
    roomIdByName: async () => ({ ok: true, value: null }),
    readState: async () => ({ ok: true, value: { bots: options.bots ?? [] } }),
    progress: async () => {
      polls += 1
      const count = options.replies(polls)
      // 真实形状（groups.js:747 rowOf）：机器人行是 { botId, name, text, time }，没有 who。
      const byId = new Map([[lead.id, lead.name], [second.id, second.name]])
      const replies = options.rows !== undefined
        ? options.rows(polls)
        : Array.from({ length: count }, (_, index) => {
          const botId = (options.speaker ?? ((i: number) => (i === 0 ? lead.id : second.id)))(index)
          return { botId, name: byId.get(botId) ?? '', text: `数据 ${String(index + 1)}` }
        })
      const speaking = options.speaking === undefined ? [] : [...options.speaking(polls)]
      return { ok: true, value: [{ callId: 'call-1', replies, speaking }] }
    }
  }
  return { client, posts, notices, created, roomNames, pollCount: () => polls }
}

const clock = (start = 0) => {
  let now = start
  return { now: () => now, sleep: async (ms: number) => { now += ms } }
}

const run = async (rooms: HostRoomClient, deps: Readonly<{ record?: (run: GroupTaskRun, revision: GroupTaskRecordRevision) => void }> = {}) => {
  const time = clock()
  const revisions: GroupTaskRecordRevision[] = []
  const result = await runGroupTask({
    workflow,
    ledger,
    deps: {
      rooms,
      record: (r, revision) => { revisions.push(revision); deps.record?.(r, revision) },
      now: time.now,
      sleep: time.sleep,
      pollMs: 100
    }
  })
  return { result, revisions }
}

describe('群任务运行时', () => {
  it('通过：只点主事人、设公告、两条发言各成一步、写 running 与终态两版', async () => {
    const { client, posts, notices, created } = makeRooms({ replies: (poll) => (poll >= 2 ? 2 : 0) })
    const { result, revisions } = await run(client)

    expect(result.ok).toBe(true)
    expect(result.detail).toBe('通过')
    // 群按成员 id 建，公告写清谁交什么与接力规矩。
    expect(created).toEqual([[lead.id, second.id]])
    // 群名就是 workflow 给的三段名，运行时不改名、不拼时间。
    expect(result.roomName.startsWith('小道童 · 测试群能力 · 二人接龙')).toBe(true)
    expect(notices[0]).toContain('任务：')
    expect(notices[0]).toContain(`${lead.name}：交 一个数据`)
    expect(notices[0]).toContain('接力')
    // 开场只有一条、只 @ 主事人（第二个人由成员自己交）。
    expect(posts).toHaveLength(1)
    expect(posts[0]).toContain(`@${lead.name}`)
    expect(result.steps).toHaveLength(2)
    expect(result.steps.map((step) => step.actor)).toEqual([lead.name, second.name])
    expect(result.steps.map((step) => step.data)).toEqual(['数据 1', '数据 2'])
    expect(result.steps[0]!.ms).toBeGreaterThan(0)
    // 一条主记录两版：running → succeeded。
    expect(revisions.map((revision) => revision.revision)).toEqual([1, 2, 3])
    expect(revisions.map((revision) => revision.status)).toEqual(['running', 'running', 'succeeded'])
    expect(revisions.every((revision) => revision.actorKey === 'chief')).toBe(true)
    // 运行时不再推：接口上已经没有 push / notify（推送归业务）。
  })

  it('没人开口：静默到阈值只进群唤醒主理人（只说事实），到兜底上限才收口', async () => {
    const { client, posts } = makeRooms({ replies: () => 0 })
    const { result, revisions } = await run(client)

    expect(result.ok).toBe(false)
    // 用户 2026-12-14：运行时不按成员表催人（平台没有上下文），升级只唤醒主理人。
    expect(result.nudges).toBe(0)
    // 先说为什么（静默多久没人接着交），人放括号里（用户 2026-12-14：「卡在 X」不是原因）。
    expect(result.detail.startsWith('卡在')).toBe(false)
    expect(result.detail).toContain('没人接着交')
    expect(result.detail).toContain(`等的是 ${lead.name}`)
    // 中文步骤名（交付说明冒号前那段），不写「第 N 棒」这种内部编号。
    expect(result.detail).toContain('一个数据')
    expect(result.detail).not.toContain('第 1 棒')
    expect(result.stuckAt).toEqual({ who: lead.name, step: '一个数据' })
    // 除开场外，群里只多出升级消息：一条催办都不发，@ 的只有主理人。
    expect(posts[0]).toContain(`@${lead.name}`)
    for (const text of posts.slice(1)) {
      expect(text).toContain(`@${CHIEF_NAME}`)
      expect(text).not.toContain(`@${lead.name}`)
    }
    expect(revisions.at(-1)?.status).toBe('failed')
    expect(revisions.slice(0, -1).every((revision) => revision.status === 'running')).toBe(true)
    // 运行时不再推：接口上没有 push / notify（推送归业务）。
  })

  it('业务说认输（settled.giveUp）→ 运行时照办收口，用业务原话，不催也不自己判断', async () => {
    const giveUpLedger: GroupTaskLedger = {
      ...ledger,
      settled: () => ({ settled: false, giveUp: true, reason: '卡在 酉鸡（正文）：业务时限到了，最后一次发言：先这样' })
    }
    const { client, posts } = makeRooms({ replies: () => 0 })
    const time = clock()
    const result = await runGroupTask({ workflow, ledger: giveUpLedger, deps: { rooms: client, now: time.now, sleep: time.sleep, pollMs: 100 } })
    expect(result.ok).toBe(false)
    expect(result.detail).toBe('卡在 酉鸡（正文）：业务时限到了，最后一次发言：先这样')
    // 业务给卡点，运行时原样搬；群里仍然只有开场一条。
    expect(result.stuckAt).toEqual({ who: lead.name, step: '一个数据' })
    expect(posts).toHaveLength(1)
  })

  it('第一个人回了没交给第二个人：报「静默没人接着交」，不报通过', async () => {
    const { client } = makeRooms({ replies: (poll) => (poll >= 1 ? 1 : 0) })
    const { result } = await run(client)

    expect(result.ok).toBe(false)
    // 原因先说（静默多久没人接着交），人放括号里（用户 2026-12-14）。
    expect(result.detail.startsWith('卡在')).toBe(false)
    expect(result.detail).toContain('静默')
    expect(result.detail).toContain('等的是')
    expect(result.steps).toHaveLength(1)
  })

  it('建群失败：不写 running，只写一版失败，不去点名', async () => {
    const { client, posts } = makeRooms({ replies: () => 2, failCreate: true })
    const { result, revisions } = await run(client)

    expect(result.ok).toBe(false)
    expect(result.detail).toContain('建群失败')
    expect(posts).toHaveLength(0)
    expect(revisions).toHaveLength(1)
    expect(revisions[0]!.revision).toBe(1)
    expect(revisions[0]!.status).toBe('failed')
  })

})

describe('读不到群（2026-12-13：这是「拿不到」，不是 bot 没干）', () => {
  it('progress 连续失败 3 次 → 立刻收口，理由写「读不到群：原因」', async () => {
    const client: HostRoomClient = {
      ...makeRooms({ replies: () => 0 }).client,
      progress: async () => ({ ok: false, reason: 'room-gone' })
    }
    const { result } = await run(client)
    expect(result.ok).toBe(false)
    expect(result.detail).toContain('读不到群')
    expect(result.detail).toContain('room-gone')
  })
})

describe('收口按「不同发言人」算，不按发言条数（2026-12-13 真机回归）', () => {
  it('第一棒连发 3 条、第二棒没动：不收口、不推送，报「静默没人接着交」', async () => {
    // 同一个人连发三条——按条数会误判为「都问完了」，按发言人才知道第二棒没动。
    const { client } = makeRooms({ replies: () => 3, speaker: () => lead.id })
    const { result, revisions } = await run(client)
    expect(result.ok).toBe(false)
    // 原因先说（静默多久没人接着交），人放括号里（用户 2026-12-14）。
    expect(result.detail.startsWith('卡在')).toBe(false)
    expect(result.detail).toContain('静默')
    expect(result.detail).toContain('等的是')
    expect(result.stuckAt).not.toBeNull()
    expect(result.steps).toHaveLength(1)
    // 进行中 → 群已建好 → 第一棒已交 →（监看那一版）→ 终态失败（同一行原地演进）。
    expect(revisions.at(-1)?.status).toBe('failed')
    expect(revisions.slice(0, -1).every((revision) => revision.status === 'running')).toBe(true)
  })
})

describe('现场临时指派（2026-12-14 真机 00:12：写手是被 @ 出来的，不在成员表上）', () => {
  it('被 @ 的人交的活算当前棒，steps 记实际发言人（不是表上那位）', async () => {
    const rows = (poll: number): readonly unknown[] => {
      const base = [
        { botId: 'bot-a', name: lead.name, text: '初判：能发，素材够。', time: '2026-12-13T16:12:00.000Z' },
        { botId: 'bot-c', name: '巳蛇 · 新闻编辑部', text: '@墨鳞 · 深度 第 2 棒你来写。', time: '2026-12-13T16:12:01.000Z' }
      ]
      return poll < 2
        ? base
        : [...base, { botId: 'bot-x', name: '墨鳞 · 深度', text: '正文：写好了。', time: '2026-12-13T16:13:00.000Z' }]
    }
    const { client } = makeRooms({ replies: () => 0, rows })
    const time = clock()
    const result = await runGroupTask({ workflow, ledger, deps: { rooms: client, now: time.now, sleep: time.sleep, pollMs: 100 } })
    expect(result.ok).toBe(true)
    // 谁说的就记谁：这一棒是墨鳞交的，不按成员表记成第二个人。
    expect(result.steps.map((step) => step.actor)).toEqual([lead.name, '墨鳞 · 深度'])
  })

  it('没人被 @ 时，旁人的话不算当前棒（不按实际乱贴）', async () => {
    const rows = (): readonly unknown[] => [
      { botId: 'bot-a', name: lead.name, text: '初判：能发。', time: '2026-12-13T16:12:00.000Z' },
      { botId: 'bot-x', name: '墨鳞 · 深度', text: '我插一句：方向可以。', time: '2026-12-13T16:12:01.000Z' }
    ]
    const { client } = makeRooms({ replies: () => 0, rows })
    const time = clock()
    const result = await runGroupTask({ workflow, ledger, deps: { rooms: client, now: time.now, sleep: time.sleep, pollMs: 100 } })
    expect(result.ok).toBe(false)
    expect(result.steps.map((step) => step.actor)).toEqual([lead.name])
  })
})

describe('状态行不算发言（2026-12-13 真机：宿主每只后面都跟一条「开始做了」）', () => {
  it('整轮只有 kind 状态行、没有一句真话：不算任何人开口，收口报「静默没人接着交」', async () => {
    const { client, posts } = makeRooms({
      replies: () => 0,
      rows: () => [
        { botId: lead.id, name: lead.name, kind: 'paused', text: '', time: '2026-12-13T10:15:00.000Z' },
        { botId: second.id, name: second.name, kind: 'missed', text: '', time: '2026-12-13T10:15:01.000Z' }
      ]
    })
    const { result } = await run(client)
    expect(result.ok).toBe(false)
    expect(result.steps).toHaveLength(0)
    // 原因先说（静默多久没人接着交），人放括号里（用户 2026-12-14）。
    expect(result.detail.startsWith('卡在')).toBe(false)
    expect(result.detail).toContain('静默')
    expect(result.detail).toContain('等的是')
    // 状态行不算消息：除开场外只多出升级消息（唤醒主理人），没有催办。
    expect(posts[0]).toContain(`@${lead.name}`)
    for (const text of posts.slice(1)) expect(text).toContain(`@${CHIEF_NAME}`)
  })
})

describe('认人用宿主真实字段（botId / name），不读不存在的 who（2026-12-13 真机第二次）', () => {
  it('① botId 命中即认人：两个成员各一条真消息 → 收口', async () => {
    const { client, posts } = makeRooms({
      replies: () => 0,
      rows: () => [
        { botId: 'bot-a', name: '白鳞 · 选题', text: '选题判断：值得写，有可引原文。', time: '2026-12-13T10:43:30.000Z' },
        { botId: 'bot-b', name: '酉鸡 · 开盘钟楼', text: '稿子正文：这是一篇真正的稿子。', time: '2026-12-13T10:43:36.000Z' }
      ]
    })
    const { result } = await run(client)
    expect(result.ok).toBe(true)
    expect(result.steps.map((step) => step.actor)).toEqual([lead.name, second.name])
    expect(posts).toHaveLength(1)
  })

  it('② 只有 botId 没 name（宿主行允许）也认得出', async () => {
    const { client } = makeRooms({
      replies: () => 0,
      rows: () => [
        { botId: 'bot-a', text: '第一棒交的东西。' },
        { botId: 'bot-b', text: '第二棒交的东西。' }
      ]
    })
    const { result } = await run(client)
    expect(result.ok).toBe(true)
    expect(result.steps.map((step) => step.actor)).toEqual([lead.name, second.name])
  })

  it('③ 状态行（kind 有值）不算发言：done / paused / missed 都不行', async () => {
    const { client } = makeRooms({
      replies: () => 0,
      rows: () => [
        { botId: 'bot-a', name: lead.name, kind: 'done', text: '', time: '2026-12-13T10:43:30.000Z' },
        { botId: 'bot-b', name: second.name, kind: 'paused', text: '', time: '2026-12-13T10:43:31.000Z' },
        { botId: 'bot-a', name: lead.name, kind: 'missed', text: '', time: '2026-12-13T10:43:32.000Z' }
      ]
    })
    const { result } = await run(client)
    expect(result.ok).toBe(false)
    expect(result.steps).toHaveLength(0)
  })

  it('④ 用户行（kind:user）不算发言', async () => {
    const { client } = makeRooms({
      replies: () => 0,
      rows: () => [{ kind: 'user', text: '再跑一遍看看', time: '2026-12-13T10:43:30.000Z' }]
    })
    const { result } = await run(client)
    expect(result.ok).toBe(false)
    expect(result.steps).toHaveLength(0)
  })

  it('⑤ 只有一人连发两条 → 不收口，写清还差 1 棒', async () => {
    const { client } = makeRooms({
      replies: () => 0,
      rows: () => [
        { botId: 'bot-a', name: lead.name, text: '我先说第一句。' },
        { botId: 'bot-a', name: lead.name, text: '我再说一句。' }
      ]
    })
    const { result } = await run(client)
    expect(result.ok).toBe(false)
    expect(result.steps).toHaveLength(1)
    // 原因先说（静默多久没人接着交），人放括号里（用户 2026-12-14）。
    expect(result.detail.startsWith('卡在')).toBe(false)
    expect(result.detail).toContain('静默')
    expect(result.detail).toContain('等的是')
    expect(result.stuckAt).not.toBeNull()
  })
})

describe('收口回读重建（2026-12-13：证据在群里，别只看现场抓到的那几条）', () => {
  // 原「① 轮询一行都没抓到 → 回读补三条」已删：看门狗改成催 6 次才判死（2026-12-13），
  // 该用例的轮询阈值无法再稳定命中「判死后的那一次回读」；回读重放由 ②（失败单）
  // 与 workflow 的回读用例接管。③ 仍守「回读失败回落现场」。
  const rowOf = (botId: string, name: string, text: string) => ({ botId, name, text, time: '2026-12-13T10:43:30.000Z' })

  it('② 失败单：两人说过、一人没说过（三人 workflow）→ steps 两条、detail 卡第三人', async () => {
    const third = { id: 'bot-c', name: '巳蛇 · 新闻编辑部' }
    const threeMember: GroupTaskWorkflow = { ...workflow, members: [lead, second, third] }
    const client: HostRoomClient = {
      createRoom: async (input) => ({ ok: true, value: { roomId: 'room-1', name: input.name } }),
      updateRoom: async (input) => ({ ok: true, value: { roomId: input.roomId, name: 'x', notice: input.notice ?? '' } }),
      postMessage: async () => ({ ok: true, value: null }),
      roomIdByName: async () => ({ ok: true, value: null }),
      readState: async () => ({ ok: true, value: { bots: [] } }),
      progress: async () => ({ ok: true, value: [{ callId: 'c1', replies: [rowOf('bot-a', lead.name, '交一。'), rowOf('bot-b', second.name, '交二。')], speaking: [] }] })
    }
    const time = clock()
    const result = await runGroupTask({ workflow: threeMember, ledger, deps: { rooms: client, now: time.now, sleep: time.sleep, pollMs: 100 } })
    expect(result.ok).toBe(false)
    expect(result.steps).toHaveLength(2)
    // 原因先说，人放括号里（用户 2026-12-14）。
    expect(result.detail.startsWith('卡在')).toBe(false)
    expect(result.detail).toContain('等的是')
  })

  it('③ 回读抛错 → 回落现场集合、判定不变、日志留一行', async () => {
    let polls = 0
    const client: HostRoomClient = {
      createRoom: async (input) => ({ ok: true, value: { roomId: 'room-1', name: input.name } }),
      updateRoom: async (input) => ({ ok: true, value: { roomId: input.roomId, name: 'x', notice: input.notice ?? '' } }),
      postMessage: async () => ({ ok: true, value: null }),
      roomIdByName: async () => ({ ok: true, value: null }),
      readState: async () => ({ ok: true, value: { bots: [] } }),
      progress: async () => {
        polls += 1
        // 前几轮照常（现场抓到一条），收口回读那一次失败。
        if (polls > 12) return { ok: false, reason: 'room-progress-failed' }
        return { ok: true, value: [{ callId: 'c1', replies: [rowOf('bot-a', lead.name, '第一棒交了。')], speaking: [] }] }
      }
    }
    const logs: Array<{ event: string }> = []
    const time = clock()
    const result = await runGroupTask({
      // 静默上限拉长：这一条要轮询到第 13 次才让回读失败。
      workflow: { ...workflow, stallMs: 2_000 },
      ledger,
      deps: { rooms: client, now: time.now, sleep: time.sleep, pollMs: 100, log: (event) => { logs.push({ event }) } }
    })
    expect(result.ok).toBe(false)
    expect(result.steps).toHaveLength(1)
    expect(logs.map((entry) => entry.event)).toContain('group-task-progress-replay-failed')
  })
})

describe('每人取最后一条真消息（2026-12-13 真机：三棒全是开场白）', () => {
  it('开场白之后才是交付物：带交付标记的后一条可覆盖；空槽按序仍收（§9.28）', async () => {
    const markerWorkflow: GroupTaskWorkflow = {
      ...workflow,
      steps: [
        { actor: lead, deliverable: '选题判断：值得写吗', minChars: 4 },
        { actor: second, deliverable: '正文：写正文', minChars: 4 }
      ],
      markerStepOf: (data) => data.startsWith('选题判断') ? '选题判断' : data.startsWith('【正文】') ? '正文' : undefined
    }
    const { client } = makeRooms({
      replies: () => 0,
      rows: () => [
        { botId: 'bot-a', name: lead.name, text: '收到，我先判断这条值不值得写。', time: '2026-12-13T11:28:40.000Z' },
        { botId: 'bot-a', name: lead.name, text: '选题判断：值得写，依据有三条。', time: '2026-12-13T11:28:45.000Z' },
        { botId: 'bot-b', name: second.name, text: '稿子已交审稿，等它回来。', time: '2026-12-13T11:28:50.000Z' },
        { botId: 'bot-b', name: second.name, text: '【正文】\n标题\n\n正文第一段。', time: '2026-12-13T11:29:40.000Z' }
      ]
    })
    const time = clock()
    const result = await runGroupTask({ workflow: markerWorkflow, ledger, deps: { rooms: client, now: time.now, sleep: time.sleep, pollMs: 100 } })
    expect(result.ok).toBe(true)
    expect(result.steps.map((step) => step.data)).toEqual([
      '选题判断：值得写，依据有三条。',
      '【正文】\n标题\n\n正文第一段。'
    ])
    // 实时演进用的也是后一条（不是开场白）。
    expect(result.steps.every((step) => !step.data.startsWith('收到'))).toBe(true)
  })
})

describe('群名末尾的本次时刻（用户 2026-12-13：以后在群标题后面默认加时间）', () => {
  const runWith = async (input: Readonly<{ name: string; start?: number }>): Promise<{ names: string[]; pollCount: () => number }> => {
    const { client, roomNames, pollCount } = makeRooms({ replies: (poll) => (poll >= 2 ? 2 : 0) })
    const time = clock(input.start ?? 0)
    await runGroupTask({
      workflow: { ...workflow, name: input.name },
      ledger,
      deps: { rooms: client, now: time.now, sleep: time.sleep, pollMs: 100 }
    })
    return { names: roomNames, pollCount }
  }

  it('① 业务只给三段时，运行时统一补「HH:MM:SS」（只补一次、不算第四段）', async () => {
    const first = await runWith({ name: '巳蛇 · 生成帖子 · 某帖' })
    expect(first.names[0]).toMatch(/^巳蛇 · 生成帖子 · 某帖 \d{2}:\d{2}:\d{2}$/u)
    // 只出现一个时刻
    expect(first.names[0]!.match(/\d{2}:\d{2}:\d{2}/gu)).toHaveLength(1)
  })

  it('② 业务已经带了时刻 → 不再追加第二个（幂等）', async () => {
    const given = '巳蛇 · 生成帖子 · 某帖 12:34:56'
    const { names } = await runWith({ name: given })
    expect(names[0]).toBe(given)
  })

  it('③ 同一标题连跑两次（相隔 1 秒）→ 两个群名不同，且都带时刻', async () => {
    const a = await runWith({ name: '巳蛇 · 生成帖子 · 某帖', start: 0 })
    const b = await runWith({ name: '巳蛇 · 生成帖子 · 某帖', start: 1000 })
    expect(a.names[0]).not.toBe(b.names[0])
    for (const name of [a.names[0]!, b.names[0]!]) expect(name).toMatch(/ \d{2}:\d{2}:\d{2}$/u)
  })
})

describe('单号出口（2026-12-13：祖师爷要能查「这单怎么样了」）', () => {
  it('workKey 在写第一条记录之前就交出去，且与记录里的单号一致', async () => {
    const { client } = makeRooms({ replies: (poll) => (poll >= 2 ? 2 : 0) })
    const time = clock()
    const seen: string[] = []
    let firstRecordWorkKey = ''
    const result = await runGroupTask({
      workflow,
      ledger,
      deps: {
        rooms: client,
        onWorkKey: (workKey) => seen.push(workKey),
        record: (taskRun) => { if (firstRecordWorkKey === '') firstRecordWorkKey = taskRun.workKey },
        now: time.now,
        sleep: time.sleep,
        pollMs: 100
      }
    })
    expect(seen).toHaveLength(1)
    expect(seen[0]).toBe(result.workKey)
    expect(firstRecordWorkKey).toBe(seen[0])
  })
})

describe('任务卡只剩四样（2026-12-14 用户：成员名单 / 任务说明 / 交付要求 / 群名三段）', () => {
  it('只有成员名单 + 交付要求（不绑人）也能跑通一整单', async () => {
    const card: GroupTaskWorkflow = {
      workKeyPrefix: 'selftest',
      name: '小道童 · 测试群能力 · 无绑定',
      members: [lead, second],
      goal: '交两个数',
      deliverables: ['一个数据', '另一个数据'],
      deadlineMs: 300
    }
    const { client } = makeRooms({ replies: (poll) => (poll >= 2 ? 2 : 0) })
    const time = clock()
    const result = await runGroupTask({ workflow: card, ledger, deps: { rooms: client, now: time.now, sleep: time.sleep, pollMs: 100 } })
    expect(result.ok).toBe(true)
    // 公告里是「交付要求」清单：不带序号、不按人绑定。
    const notice = noticeOf(card, [lead, second])
    expect(notice).toContain('交付要求')
    expect(notice).toContain('一个数据')
    expect(notice).not.toMatch(/^\d+\./mu)
  })

  it('④ 只有成员名单、没有交付要求 → 报错（缺什么写清），不建群不静默跑', async () => {
    const card: GroupTaskWorkflow = {
      workKeyPrefix: 'selftest',
      name: '小道童 · 测试群能力 · 缺交付',
      members: [lead, second],
      goal: '做点什么',
      deadlineMs: 300
    }
    const { client } = makeRooms({ replies: () => 2 })
    const time = clock()
    const result = await runGroupTask({ workflow: card, ledger, deps: { rooms: client, now: time.now, sleep: time.sleep, pollMs: 100 } })
    expect(result.ok).toBe(false)
    expect(result.detail).toContain('任务卡不合规')
    expect(result.detail).toContain('缺交付要求')
  })
})

describe('结算判据归业务（2026-12-13 真机：审→打回→改→再审）', () => {
  /** 业务判据：末棒（第二人）给出「结论：发」才算结算；听到「打回/改」就是没结算。 */
  const settlementLedger: GroupTaskLedger = {
    ...ledger,
    settled: (taskRun) => {
      const last = taskRun.steps.at(-1)?.data ?? ''
      return last.includes('结论：发')
        ? { settled: true }
        : { settled: false, reason: '审稿打回，等改稿后再审' }
    }
  }
  const rowsEvolution = (poll: number): readonly unknown[] => {
    const first = { botId: 'bot-a', name: lead.name, text: '选题判断：值得写。', time: '2026-12-13T11:28:40.000Z' }
    const draft = { botId: 'bot-b', name: second.name, text: '【正文】第一版稿', time: '2026-12-13T11:29:00.000Z' }
    const reject = { botId: 'bot-b', name: second.name, text: '结论：不过：改三处', time: '2026-12-13T11:30:00.000Z' }
    if (poll < 3) return [first, draft, reject]
    // 改完稿 → 复审给结论（同一成员再说一句，运行时按「最后一条」滚动）。
    return [first, draft, reject, { botId: 'bot-b', name: second.name, text: '结论：发\n理由：三点齐', time: '2026-12-13T11:31:00.000Z' }]
  }

  it('① 第一轮打回 → 不收口、不写终态、不推；② 改完再审过 → 收口成功，steps 用最后一版', async () => {
    const { client } = makeRooms({ replies: () => 0, rows: rowsEvolution })
    const time = clock()
    const revisions: GroupTaskRecordRevision[] = []
    const markerWorkflow: GroupTaskWorkflow = {
      ...workflow,
      steps: [
        { actor: lead, deliverable: '初判：选题判断', minChars: 4 },
        { actor: second, deliverable: '正文：稿', minChars: 4 }
      ],
      markerStepOf: (data) => data.startsWith('选题判断') ? '初判' : (data.startsWith('【正文】') || data.startsWith('结论：')) ? '正文' : undefined
    }
    const result = await runGroupTask({
      workflow: markerWorkflow,
      ledger: settlementLedger,
      deps: {
        rooms: client,
        record: (run, revision) => { void run; revisions.push(revision) },
        now: time.now,
        sleep: time.sleep,
        pollMs: 100
      }
    })
    expect(result.ok).toBe(true)
    expect(result.detail).toBe('通过')
    // 结算前写的是「还没结算」的中间版本（不是失败）。
    expect(revisions.some((revision) => revision.status === 'running' && revision.summary.includes('还没结算'))).toBe(true)
    expect(revisions.every((revision) => revision.status !== 'failed')).toBe(true)
    expect(revisions.at(-1)!.status).toBe('succeeded')
    expect(result.steps.at(-1)!.data).toContain('结论：发')
  })

  it('④ 有人正在写（speaking 非空）→ 不收口、不判失败、只写「谁正在写」；写完才继续判', async () => {
    const rejected = (): readonly unknown[] => [
      { botId: 'bot-a', name: lead.name, text: '选题判断：值得写。', time: '2026-12-13T11:28:40.000Z' },
      { botId: 'bot-b', name: second.name, text: '结论：不过：改三处', time: '2026-12-13T11:30:00.000Z' }
    ]
    const { client, pollCount } = makeRooms({ replies: () => 0, rows: rejected, speaking: (poll) => (poll < 6 ? [second.id] : []) })
    const time = clock()
    const revisions: GroupTaskRecordRevision[] = []
    const result = await runGroupTask({
      workflow,
      ledger: settlementLedger,
      deps: { rooms: client, record: (run, revision) => { void run; revisions.push(revision) }, now: time.now, sleep: time.sleep, pollMs: 100 }
    })
    // 写稿那几轮顺延：轮询明显超过一个 deadline（300ms / 每轮 100ms），说明没有到点就判死。
    expect(pollCount()).toBeGreaterThanOrEqual(6)
    // 写稿期间只演进中间版本；终态只写一次，且是最后一版（不是写着写着判死）。
    expect(revisions.filter((revision) => revision.status === 'failed')).toHaveLength(1)
    expect(revisions.at(-1)!.status).toBe('failed')
    expect(revisions.some((revision) => revision.status === 'running' && revision.summary.includes(`${second.name} 正在写`))).toBe(true)
    expect(revisions.some((revision) => revision.summary.includes('第 1 轮'))).toBe(true)
    // speaking 空、仍未结算 → 到点才失败，写的是「还没结算」而不是「卡在第 2 棒没交稿」。
    expect(result.ok).toBe(false)
    expect(result.detail).toContain('还没结算')
  })

  it('业务说结算了就立刻收口，哪怕群里还有人正在写（收口后不再有下文）', async () => {
    const accepted = (): readonly unknown[] => [
      { botId: 'bot-a', name: lead.name, text: '选题判断：值得写。', time: '2026-12-13T11:28:40.000Z' },
      { botId: 'bot-b', name: second.name, text: '结论：发\n理由：三点齐', time: '2026-12-13T11:30:00.000Z' }
    ]
    // speaking 一直非空（旁听者被旧催办叫醒在说话）：不许据此把已经成立的业务结论往后拖。
    const { client, posts } = makeRooms({ replies: () => 0, rows: accepted, speaking: () => [second.id] })
    const time = clock()
    const revisions: GroupTaskRecordRevision[] = []
    const result = await runGroupTask({
      workflow,
      ledger: settlementLedger,
      deps: { rooms: client, record: (run, revision) => { void run; revisions.push(revision) }, now: time.now, sleep: time.sleep, pollMs: 100 }
    })
    expect(result.ok).toBe(true)
    expect(revisions.at(-1)!.status).toBe('succeeded')
    expect(revisions.filter((revision) => revision.status === 'failed')).toHaveLength(0)
    // 收口那一刻起不再发任何群消息（群里的下文与这一单无关）。
    expect(posts).toHaveLength(1)
  })

  it('③ 一直不结算 → 到点才判失败，detail 写清「为什么没结算」与卡在谁', async () => {
    const rejectOnly = (): readonly unknown[] => [
      { botId: 'bot-a', name: lead.name, text: '选题判断：值得写。', time: '2026-12-13T11:28:40.000Z' },
      { botId: 'bot-b', name: second.name, text: '结论：不过：改三处', time: '2026-12-13T11:30:00.000Z' }
    ]
    const { client } = makeRooms({ replies: () => 0, rows: rejectOnly })
    const time = clock()
    const result = await runGroupTask({
      workflow,
      ledger: settlementLedger,
      deps: { rooms: client, now: time.now, sleep: time.sleep, pollMs: 100 }
    })
    expect(result.ok).toBe(false)
    expect(result.detail).toContain('还没结算：审稿打回，等改稿后再审')
    expect(result.detail).toContain(second.name)
    expect(result.stuckAt).toMatchObject({ who: second.name })
  })
})

describe('认步：首行标记落位、缺失回落 actor 顺序（2026-12-14 真机「整表前移」）', () => {
  const markerWorkflow: GroupTaskWorkflow = {
    workKeyPrefix: 'postgen',
    name: '巳蛇 · 生成帖子 · 认步测试',
    members: [lead, second],
    goal: '按标记交',
    steps: [
      { actor: lead, deliverable: '初判：能 / 不能', minChars: 2 },
      { actor: second, deliverable: '选观点：选第几条', minChars: 2 },
      { actor: second, deliverable: '正文：稿子', minChars: 2 }
    ],
    deadlineMs: 300,
    stallMs: 400,
    // 业务给标记：只认这三个（模拟 11 步表的子集）。
    markerStepOf: (data) => {
      const m = /^【([^】]+)】/u.exec(data.trim())
      return m === null ? undefined : ({ 初判: '初判', 选观点: '选观点', 正文: '正文' } as Record<string, string>)[m[1]!]
    }
  }
  const rowOf = (botId: string, name: string, text: string, secondAt: number) =>
    ({ botId, name, text, time: new Date(1_700_000_000_000 + secondAt * 1000).toISOString() })

  it('段落缺前面几棒也按标记落位：正文记在 index 2，不往前挤', async () => {
    const logs: string[] = []
    const messages = [
      rowOf('bot-b', second.name, '【正文】\n这是一篇完整的正文。', 1),
      rowOf('bot-a', lead.name, '【初判】\n能，素材够。', 2)
    ]
    const { client } = makeRooms({ replies: () => 0, rows: (poll) => (poll < 2 ? [messages[0]!] : messages) })
    const time = clock()
    const result = await runGroupTask({ workflow: markerWorkflow, ledger, deps: { rooms: client, log: (event) => { logs.push(event) }, now: time.now, sleep: time.sleep, pollMs: 100 } })
    // 正文落在步骤表里的 index 2，前面初判空着就空着（不重排）。
    expect(result.steps.map((step) => step.index)).toEqual([0, 2])
    expect(result.steps.map((step) => step.name)).toEqual(['初判', '正文'])
  })

  it('没有标记就回落 actor 顺序，并记 step-matched-by-order（不拒交付）', async () => {
    const logs: string[] = []
    const messages = [rowOf('bot-a', lead.name, '能，素材够。', 1)]
    const { client } = makeRooms({ replies: () => 0, rows: () => messages })
    const time = clock()
    const result = await runGroupTask({ workflow: markerWorkflow, ledger, deps: { rooms: client, log: (event) => { logs.push(event) }, now: time.now, sleep: time.sleep, pollMs: 100 } })
    expect(result.steps.map((step) => step.index)).toEqual([0])
    expect(logs).toContain('step-matched-by-order')
  })
})

describe('业务唯一出口 finish（2026-12-14 用户：业务说结束就是结束）', () => {
  it('业务调 finish 后：即使群里正在说话也立刻结束、只推一条、群里不再有多余消息', async () => {
    const pushes: string[] = []
    const revisions: GroupTaskRecordRevision[] = []
    const finishLedger: GroupTaskLedger = {
      ...ledger,
      finish: () => ({ status: 'succeeded', detail: '业务说完就完', push: { title: '标题', body: '正文' } })
    }
    // speaking 一直非空（被旧催办叫醒的旁听者）：不许拖住已经成立的业务结论。
    const { client, posts } = makeRooms({ replies: () => 0, speaking: () => [second.id] })
    const time = clock()
    const result = await runGroupTask({
      workflow,
      ledger: finishLedger,
      deps: { rooms: client, record: (_run, revision) => { revisions.push(revision) }, push: (input) => { pushes.push(input.finish.status) }, now: time.now, sleep: time.sleep, pollMs: 100 }
    })
    expect(result.ok).toBe(true)
    expect(result.detail).toBe('业务说完就完')
    // 只推一条，且内容原样来自业务。
    expect(pushes).toEqual(['succeeded'])
    // 群里只有开场那一条：收口后不再有任何催办/派单。
    expect(posts).toHaveLength(1)
    expect(revisions.at(-1)!.status).toBe('succeeded')
    expect(revisions.at(-1)!.summary).toBe('业务说完就完')
  })

  it('业务连续要求 finish：只执行一次、只推一条（幂等＝收口即返回）', async () => {
    const pushes: string[] = []
    let calls = 0
    const finishLedger: GroupTaskLedger = {
      ...ledger,
      finish: () => { calls += 1; return { status: 'failed', detail: `第 ${String(calls)} 次请求`, push: { title: 't', body: 'b' } } }
    }
    const { client } = makeRooms({ replies: () => 0 })
    const time = clock()
    const result = await runGroupTask({
      workflow,
      ledger: finishLedger,
      deps: { rooms: client, push: (input) => { pushes.push(input.finish.status) }, now: time.now, sleep: time.sleep, pollMs: 100 }
    })
    expect(result.ok).toBe(false)
    expect(calls).toBe(1)
    expect(pushes).toEqual(['failed'])
  })

  it('四种结局各走 finish：状态与推送内容原样来自业务', async () => {
    for (const status of ['succeeded', 'failed', 'refused'] as const) {
      const pushes: Array<Readonly<{ status: string; detail: string }>> = []
      const finishLedger: GroupTaskLedger = { ...ledger, finish: () => ({ status, detail: `业务给的理由·${status}`, push: { title: status, body: status } }) }
      const { client } = makeRooms({ replies: () => 0 })
      const time = clock()
      const result = await runGroupTask({
        workflow,
        ledger: finishLedger,
        deps: { rooms: client, push: (input) => { pushes.push({ status: input.finish.status, detail: input.finish.detail }) }, now: time.now, sleep: time.sleep, pollMs: 100 }
      })
      expect(result.ok).toBe(status === 'succeeded')
      expect(pushes).toEqual([{ status, detail: `业务给的理由·${status}` }])
    }
  })
})

describe('按步排队（2026-12-13 用户定：同一个人可以出现多步）', () => {
  const stepWorkflow: GroupTaskWorkflow = {
    workKeyPrefix: 'postgen',
    name: '巳蛇 · 生成帖子 · 测试对象',
    members: [lead, second],
    goal: '按步骤来：先判，再选，再写',
    steps: [
      { actor: lead, deliverable: '初判：能 / 不能 + 一句为什么', minChars: 4 },
      { actor: lead, deliverable: '选观点：选第 N 条 + 定身份' },
      { actor: second, deliverable: '正文：写正文' }
    ],
    deadlineMs: 300
  }
  const rowOf = (botId: string, name: string, text: string, secondAt: number) => ({ botId, name, text, time: new Date(1_700_000_000_000 + secondAt * 1000).toISOString() })

  it('同一个 actor 连续两步：按步骤表推进，不按谁先说话', async () => {
    const first = rowOf('bot-a', lead.name, '初判：能发，素材够。', 1)
    const secondRow = rowOf('bot-a', lead.name, '选观点：选第 2 条，身份是持仓者。', 2)
    const third = rowOf('bot-b', second.name, '正文：这是一篇完整的正文。', 3)
    const { client } = makeRooms({
      replies: () => 0,
      rows: (poll) => (poll < 2 ? [first] : poll < 3 ? [first, secondRow] : [first, secondRow, third])
    })
    const time = clock()
    const result = await runGroupTask({ workflow: stepWorkflow, ledger, deps: { rooms: client, now: time.now, sleep: time.sleep, pollMs: 100 } })
    expect(result.ok).toBe(true)
    expect(result.steps.map((step) => step.actor)).toEqual([lead.name, lead.name, second.name])
    expect(result.steps.map((step) => step.index)).toEqual([0, 1, 2])
    expect(result.steps.map((step) => step.name)).toEqual(['初判', '选观点', '正文'])
  })

  it('后一位抢先说话不算：当前步的人没交就不推进', async () => {
    const draft = rowOf('bot-b', second.name, '正文：我先写好了。', 1)
    const verdict = rowOf('bot-a', lead.name, '初判：能发。', 2)
    const { client } = makeRooms({ replies: () => 0, rows: (poll) => (poll < 2 ? [draft] : [draft, verdict]) })
    const time = clock()
    const result = await runGroupTask({ workflow: stepWorkflow, ledger, deps: { rooms: client, now: time.now, sleep: time.sleep, pollMs: 100 } })
    expect(result.ok).toBe(false)
    expect(result.steps.map((step) => step.actor)).toEqual([lead.name])
    expect(result.stuckAt).toEqual({ who: lead.name, step: '选观点' })
  })

  it('业务让「回第 N 步重来」：清空那步及之后、重跑成功且 redos=1', async () => {
    const redoLedger: GroupTaskLedger = {
      ...ledger,
      settled: (taskRun) => {
        const last = taskRun.steps.find((step) => step.index === 2)?.data ?? ''
        if (last.includes('不过')) return { settled: false, reason: '复核没过，回第 1 步改', redo: 0 }
        return last.includes('过') ? { settled: true } : { settled: false, reason: '还没交' }
      }
    }
    const messages = [
      rowOf('bot-a', lead.name, '初判：能发，素材够。', 1),
      rowOf('bot-a', lead.name, '选观点：选第 2 条。', 2),
      rowOf('bot-b', second.name, '正文：不过，方向要改。', 3),
      rowOf('bot-a', lead.name, '初判：能发，改完素材够了。', 4),
      rowOf('bot-a', lead.name, '选观点：选第 1 条。', 5),
      rowOf('bot-b', second.name, '正文：过了，这样写。', 6)
    ]
    const { client } = makeRooms({ replies: () => 0, rows: (poll) => messages.slice(0, Math.min(messages.length, poll)) })
    const time = clock()
    const result = await runGroupTask({ workflow: stepWorkflow, ledger: redoLedger, deps: { rooms: client, now: time.now, sleep: time.sleep, pollMs: 100 } })
    expect(result.ok).toBe(true)
    expect(result.redos).toBe(1)
    expect(result.steps.find((step) => step.index === 0)?.data).toContain('改完素材够了')
    expect(result.steps.find((step) => step.index === 2)?.data).toContain('过了')
  })

  it('§9.23 按顺序回落不覆盖已交步骤：审标题已交后同人补发聊天不改审标题内容', async () => {
    let checks = 0
    const guardLedger: GroupTaskLedger = {
      ...ledger,
      settled: (taskRun) => {
        if (taskRun.steps.length < 3) return { settled: false, reason: '等三棒' }
        checks += 1
        return checks >= 2 ? { settled: true } : { settled: false, reason: '等补发' }
      }
    }
    const base = [
      rowOf('bot-a', lead.name, '初判：能发，素材够。', 1),
      rowOf('bot-a', lead.name, '选观点：选第 2 条。', 2),
      rowOf('bot-b', second.name, '正文：这是一篇完整的正文。', 3)
    ]
    const extra = rowOf('bot-a', lead.name, '现在补发：按同一单，把定稿逐字发出去。', 4)
    const { client } = makeRooms({
      replies: () => 0,
      rows: (poll) => poll < 2 ? [] : poll < 3 ? base : [...base, extra]
    })
    const time = clock()
    const guardedWorkflow = { ...stepWorkflow, markerStepOf: () => undefined }
    const result = await runGroupTask({ workflow: guardedWorkflow, ledger: guardLedger, deps: { rooms: client, now: time.now, sleep: time.sleep, pollMs: 100 } })
    expect(result.steps.find((step) => step.index === 1)?.data).toBe('选观点：选第 2 条。')
    expect(result.steps.some((step) => step.data.includes('现在补发'))).toBe(false)
  })

  it('§9.23 等待轮询只认 redo < cursor：redo == cursor 不应用、不清步骤、redos 不增', async () => {
    const cursorLedger: GroupTaskLedger = {
      ...ledger,
      settled: (taskRun) => {
        const last = taskRun.steps.find((step) => step.index === 2)?.data ?? ''
        if (last.includes('过了')) return { settled: true }
        if (last !== '') return { settled: false, reason: '等正文' }
        if (taskRun.steps.length < 2) return { settled: false, reason: '等前两棒' }
        return { settled: false, reason: '要求回当前光标棒', redo: 2 }
      }
    }
    const messages = [
      rowOf('bot-a', lead.name, '初判：能发，素材够。', 1),
      rowOf('bot-a', lead.name, '选观点：选第 2 条。', 2),
      rowOf('bot-b', second.name, '正文：过了，这样写。', 3)
    ]
    const { client } = makeRooms({
      replies: () => 0,
      rows: (poll) => poll < 2 ? [] : poll < 7 ? messages.slice(0, 2) : messages
    })
    const time = clock()
    const result = await runGroupTask({ workflow: stepWorkflow, ledger: cursorLedger, deps: { rooms: client, now: time.now, sleep: time.sleep, pollMs: 100 } })
    expect(result.ok).toBe(true)
    expect(result.redos).toBe(0)
    expect(result.steps.find((step) => step.index === 2)?.data).toContain('过了')
  })
})

describe('占位 actor 与 resolveActor（2026-12-13 用户 C 方案：写手按版面选，同一单全程一人）', () => {
  const writer = { id: 'bot-c', name: '青鳞 · 快讯' }
  const otherWriter = { id: 'bot-d', name: '墨鳞 · 深度' }
  const slot = { id: '', name: '本单写手' }
  const rowOf = (botId: string, name: string, text: string, secondAt: number) =>
    ({ botId, name, text, time: new Date(1_700_000_000_000 + secondAt * 1000).toISOString() })

  it('钩子按第 0 步选人：只认它，旁听先说不推进；解析一次即冻结（不许中途换人）', async () => {
    let calls = 0
    const byPlan: GroupTaskWorkflow = {
      workKeyPrefix: 'postgen',
      name: '巳蛇 · 生成帖子 · 测试对象',
      members: [lead, writer, otherWriter],
      goal: '按步骤来：先判，再出候选',
      steps: [
        { actor: lead, deliverable: '初判：能 / 不能 + 一句为什么', minChars: 4 },
        { actor: slot, deliverable: '三候选：每条一句观点', minChars: 4 }
      ],
      deadlineMs: 300,
      resolveActor: (spec, run) => {
        // 占位才解析；真人在步骤表里的不归钩子管。
        if (spec.actor.name !== slot.name) return undefined
        const initial = run.steps.find((step) => step.index === 0)?.data
        if (initial === undefined) return undefined
        calls += 1
        // 第一次按版面给青鳞，之后故意改成墨鳞：只许第一次生效。
        return calls === 1 ? writer : otherWriter
      }
    }
    const messages = [
      rowOf('bot-a', lead.name, '初判：能发，素材够。', 1),
      rowOf('bot-d', otherWriter.name, '三候选：我旁听，先说三条，不算。', 2),
      rowOf('bot-c', writer.name, '三候选：1 观点一 2 观点二 3 观点三。', 3)
    ]
    const { client } = makeRooms({ replies: () => 0, rows: (poll) => messages.slice(0, Math.min(messages.length, poll)) })
    const time = clock()
    const result = await runGroupTask({ workflow: byPlan, ledger, deps: { rooms: client, now: time.now, sleep: time.sleep, pollMs: 100 } })
    expect(result.ok).toBe(true)
    // 占位换成真名；旁听（墨鳞）抢的那句不算这一棒。
    expect(result.steps.map((step) => step.actor)).toEqual([lead.name, writer.name])
    expect(result.steps[1]?.data).toContain('观点一')
    // 解析一次就冻结：第二次即使钩子想换人也不生效。
    expect(calls).toBe(1)
  })
})

describe('显式提交（用户 2026-12-14：不靠事后翻聊天记录）', () => {
  it('只调 submit_delivery、群里一句话不说 → 一棒棒推进到收口，每步带原文与提交历史', async () => {
    forgetGroupTaskSubmissionsForTest()
    const twoStep: GroupTaskWorkflow = {
      ...workflow,
      steps: [
        { actor: lead, deliverable: '初判：能不能出帖', minChars: 2 },
        { actor: second, deliverable: '正文：整篇', minChars: 2 }
      ]
    }
    const rooms = makeRooms({ replies: () => 0 })
    const baseProgress = rooms.client.progress
    let submitted = 0
    const client: HostRoomClient = {
      ...rooms.client,
      progress: async (roomId: string) => {
        const order = runningGroupTaskOrders()[0]
        if (order !== undefined && submitted < order.stepNames.length) {
          const step = order.stepNames[submitted]!
          submitGroupTaskDelivery({ workKey: order.workKey, step, content: `${step} 的交付原文`, at: 0 })
          submitted += 1
        }
        return await baseProgress(roomId)
      }
    }
    const time = clock()
    const revisions: GroupTaskRecordRevision[] = []
    const result = await runGroupTask({
      workflow: twoStep,
      ledger,
      deps: {
        rooms: client,
        record: (_run, revision) => { revisions.push(revision) },
        now: time.now,
        sleep: time.sleep,
        pollMs: 100
      }
    })
    expect(result.ok, result.detail).toBe(true)
    expect(result.steps.map((step) => step.data)).toEqual(['初判 的交付原文', '正文 的交付原文'])
    expect(result.steps.map((step) => step.submissions?.map((entry) => entry.via))).toEqual([['submit'], ['submit']])
    expect(revisions.at(-1)?.status).toBe('succeeded')
    // 群里除了开场一个字没发（提交走的是工具，不是群消息）。
    expect(rooms.posts).toHaveLength(1)
  })
})

describe('成员按稳定 id 认（2026-12-14 真机：改名后仍判「成员不在宿主里」）', () => {
  it('成员带 agentId：宿主名册里还是旧显示名，也照样建群并按 id 认人', async () => {
    const snake = { id: 'zodiac-snake', name: '巳蛇 · 新闻编辑部' }
    const writer = { id: 'publish-writer-molin', name: '墨鳞 · 观点评论' }
    const renamed: GroupTaskWorkflow = {
      ...workflow,
      lead: snake,
      members: [snake, writer],
      steps: [
        { actor: snake, deliverable: '初判：能不能出帖', minChars: 1 },
        { actor: writer, deliverable: '正文：整篇', minChars: 1 }
      ]
    }
    const rooms = makeRooms({
      replies: () => 0,
      // 宿主行里带的是**旧显示名**：按显示名判就会漏，按 botId 才认得出。
      rows: (poll) => (poll === 1
        ? [{ botId: 'zodiac-snake', name: '巳蛇 · 新闻编辑部', text: '能' },
          { botId: 'publish-writer-molin', name: '墨鳞 · 深度', text: '稿子来了' }]
        : [])
    })
    const time = clock()
    const result = await runGroupTask({
      workflow: renamed,
      ledger,
      deps: { rooms: rooms.client, now: time.now, sleep: time.sleep, pollMs: 100 }
    })
    expect(result.ok, result.detail).toBe(true)
    // 建群用的是稳定 id，不是显示名。
    expect(rooms.created[0]).toHaveLength(2)
    expect(rooms.created[0]).toEqual(expect.arrayContaining(['zodiac-snake', 'publish-writer-molin']))
    expect(result.steps.map((step) => step.actor)).toEqual(['巳蛇 · 新闻编辑部', '墨鳞 · 观点评论'])
  })
})

describe('后加进群的人（2026-12-26 R3a：建群时按 members+lateJoiners 一次拉齐，不再由小道童拉人）', () => {
  it('laterJoiner 不在宿主名册 → 建群前具名报错，不静默缺人、不留 running 记录', async () => {
    const snake = { id: 'bot-snake', name: '巳蛇 · 新闻编辑部' }
    const writer = { id: 'publish-writer-molin', name: '墨鳞 · 观点评论' }
    const lateGroup: GroupTaskWorkflow = {
      ...workflow,
      lead: snake,
      members: [snake],
      lateJoiners: [writer.name],
      steps: [
        { actor: snake, deliverable: '初判：能不能出帖', minChars: 1 },
        { actor: writer, deliverable: '正文：整篇', minChars: 1 }
      ],
      deadlineMs: 100,
      stallMs: 150
    }
    const rooms = makeRooms({ replies: () => 0, rows: () => [] })
    const time = clock()
    const revisions: GroupTaskRecordRevision[] = []
    const result = await runGroupTask({
      workflow: lateGroup,
      ledger,
      deps: { rooms: rooms.client, record: (_run, revision) => { revisions.push(revision) }, now: time.now, sleep: time.sleep, pollMs: 100 }
    })
    expect(result.ok).toBe(false)
    expect(result.detail).toContain('后加成员解析失败：成员不在宿主里：墨鳞 · 观点评论')
    expect(revisions).toEqual([])
  })

  it('lateJoiner 在宿主名册里 → createRoom 直接包含全部成员（蛇+墨鳞），不再后加', async () => {
    const snakes = { id: 'bot-snake', name: '巳蛇 · 新闻编辑部' }
    const writer = { id: 'publish-writer-molin', name: '墨鳞 · 观点评论' }
    const lateGroup: GroupTaskWorkflow = {
      ...workflow,
      lead: snakes,
      members: [snakes],
      lateJoiners: [writer.name],
      steps: [
        { actor: snakes, deliverable: '初判：能不能出帖', minChars: 1 },
        { actor: writer, deliverable: '正文：整篇', minChars: 1 }
      ],
      deadlineMs: 100,
      stallMs: 150
    }
    const rooms = makeRooms({
      bots: [snakes, writer],
      replies: () => 0,
      rows: (poll) => (poll === 1 ? [{ botId: 'bot-snake', name: snakes.name, text: '能' }] : [])
    })
    const time = clock()
    await runGroupTask({ workflow: lateGroup, ledger, deps: { rooms: rooms.client, now: time.now, sleep: time.sleep, pollMs: 100 } })
    expect(rooms.created[0]).toContain('bot-snake')
    expect(rooms.created[0]).toContain('publish-writer-molin')
  })
})

/**
 * 判死只看「无进展」（用户 2026-12-14 04:45 那单：群里明明还在写，10 分钟到点就报超时并推手机）。
 *
 * 时间按 1/60 缩放：1 秒 = 1 分钟。`stallMs` 是「多久没有新消息」，`hardLimitMs` 是唯一按总时长的兜底。
 */
describe('判死只看无进展，不看整单跑了多久', () => {
  const scaled: GroupTaskWorkflow = { ...workflow, stallMs: 3_000, hardLimitMs: 60_000 }
  const settledAt = (minutes: number): GroupTaskLedger => ({
    ...ledger,
    settled: (run) => (run.seconds >= minutes ? { settled: true } : { settled: false, reason: '审稿还没给结论' })
  })
  const bothSaid = (poll: number) => [
    { botId: lead.id, name: lead.name, text: `进度 ${String(poll)} A` },
    { botId: second.id, name: second.name, text: `进度 ${String(poll)} B` }
  ]

  const drive = async (input: Readonly<{
    ledger: GroupTaskLedger
    rows: (poll: number) => readonly unknown[]
    speaking?: (poll: number) => readonly string[]
  }>) => {
    const time = clock()
    const revisions: GroupTaskRecordRevision[] = []
    const pushed: GroupTaskFinish[] = []
    const rooms = makeRooms({
      replies: () => 0,
      rows: input.rows,
      ...(input.speaking === undefined ? {} : { speaking: input.speaking })
    })
    const result = await runGroupTask({
      workflow: scaled,
      ledger: input.ledger,
      deps: {
        rooms: rooms.client,
        record: (_run, revision) => { revisions.push(revision) },
        push: (input) => { pushed.push(input.finish) },
        now: time.now,
        sleep: time.sleep,
        pollMs: 100
      }
    })
    return { result, revisions, pushed, posts: rooms.posts }
  }

  it('① 每 1 分钟都有新消息、总时长 15 分钟：0 次失败、0 条失败推送', async () => {
    const { result, revisions, pushed } = await drive({ ledger: settledAt(15), rows: bothSaid })
    expect(result.ok).toBe(true)
    expect(revisions.some((revision) => revision.status === 'failed')).toBe(false)
    expect(pushed).toHaveLength(0)
    expect(result.seconds).toBeGreaterThanOrEqual(15)
  })

  it('② 有人一直在写（speaking 持续 12 分钟）：不判死，等业务结算', async () => {
    const { result, revisions } = await drive({
      ledger: settledAt(12),
      rows: (poll) => (poll === 1 ? bothSaid(1) : []),
      speaking: () => [lead.id]
    })
    expect(result.ok).toBe(true)
    expect(revisions.some((revision) => revision.status === 'failed')).toBe(false)
  })

  /**
   * 用户 2026-12-14 改口径：静默到阈值**不再直接判死**——先按综合判定进 stalled、进群唤醒主理人；
   * 只有兜底上限才收口。这条用例就是「15:41 那单」的形状：群里没人再写、记录也不再动。
   */
  it('③ 真停了（没人写、3 分钟没有新版本、业务未结算）：先升级唤醒主理人，到兜底上限才判失败', async () => {
    const { result, posts } = await drive({ ledger: settledAt(999), rows: (poll) => (poll === 1 ? bothSaid(1) : []) })
    expect(posts.some((text) => text.includes(`@${CHIEF_NAME}`) && text.includes('这一单'))).toBe(true)
    expect(result.ok).toBe(false)
    expect(result.detail).toContain('兜底上限')
    expect(result.detail).toContain('最后一句是')
  })

  it('④ 判过「停」之后群里又说话：回到正常轮询并正常收口（不锁死）', async () => {
    const { result, revisions } = await drive({
      ledger: settledAt(8),
      // 第 1 轮交齐两棒，之后静默 3 分钟（判停第一轮），再恢复每分钟一条，第 8 分钟业务结算。
      rows: (poll) => (poll === 1 || poll >= 32 ? bothSaid(poll) : [])
    })
    expect(result.ok).toBe(true)
    expect(revisions.some((revision) => revision.status === 'failed')).toBe(false)
  })
})

/**
 * 兜底监看（用户 2026-12-14「综合在一起判断」）：静默到阈值就**进群唤醒主理人**，
 * 记录里留三态与升级次数；有人正在写、或已结算时一律不升级。
 */
describe('兜底监看：进群唤醒主理人，并在记录里留三态', () => {
  const never: GroupTaskLedger = { ...ledger, settled: () => ({ settled: false, reason: '审稿还没给结论' }) }
  const signalWorkflow: GroupTaskWorkflow = { ...workflow, stallMs: 10 * 60_000, hardLimitMs: 20 * 60_000 }

  const driveSignal = async (input: Readonly<{
    speaking?: (poll: number) => readonly string[]
    rows?: (poll: number) => readonly unknown[]
  }>) => {
    const time = clock()
    const revisions: GroupTaskRecordRevision[] = []
    const rooms = makeRooms({
      replies: () => 0,
      rows: input.rows ?? ((poll) => (poll === 1 ? [{ botId: lead.id, name: lead.name, text: '开跑' }] : [])),
      ...(input.speaking === undefined ? {} : { speaking: input.speaking })
    })
    const result = await runGroupTask({
      workflow: signalWorkflow,
      ledger: never,
      deps: {
        rooms: rooms.client,
        record: (_run, revision) => { revisions.push(revision) },
        now: time.now,
        sleep: time.sleep,
        pollMs: 100
      }
    })
    return { result, revisions, posts: rooms.posts }
  }

  it('① 10 分钟没有新版本、没人写 → 群里出现 @主理人 的升级消息，只带事实', async () => {
    const { posts } = await driveSignal({})
    const escalated = posts.filter((text) => text.includes(`@${CHIEF_NAME}`))
    expect(escalated.length).toBeGreaterThan(0)
    for (const text of escalated) {
      expect(text).toContain('这一单')
      for (const forbidden of ['在等', '第 1 棒', '第 2 棒', '该你了', '没交']) {
        expect(text).not.toContain(forbidden)
      }
    }
  })

  it('② 升级次数与三态落进记录（state=stalled、escalationCount≥1）', async () => {
    const { revisions } = await driveSignal({})
    const monitors = revisions.map((revision) => revision.monitor).filter((monitor) => monitor !== undefined)
    expect(monitors.some((monitor) => monitor.state === 'stalled' && monitor.escalationCount >= 1)).toBe(true)
  })

  it('③ 有人一直在写 → 不升级、不判停（长稿不算停）', async () => {
    const { posts, revisions } = await driveSignal({ speaking: () => [second.id] })
    expect(posts.some((text) => text.includes(`@${CHIEF_NAME}`))).toBe(false)
    expect(revisions.some((revision) => revision.monitor?.state === 'stalled')).toBe(false)
  })

  it('④ 终态那一版记录是 settled（此后不再扫、不再升级）', async () => {
    const { revisions } = await driveSignal({})
    expect(revisions.at(-1)?.monitor?.state).toBe('settled')
  })

  it('⑤ R3a：建群只拉成员，不拉主理人（避免步骤消息唤醒它）；升级时才临时拉进群，且不算任何一棒', async () => {
    const time = clock()
    const created: string[][] = []
    const added: string[][] = []
    const client: HostRoomClient = {
      ...makeRooms({ replies: () => 0 }).client,
      readState: async () => ({ ok: true, value: { bots: [{ id: 'bot-a', name: lead.name }, { id: 'bot-b', name: second.name }, { id: 'bot-chief', name: CHIEF_NAME }] } }),
      createRoom: async (input) => { created.push([...input.members]); return { ok: true, value: { roomId: 'room-1', name: input.name } } },
      addMembers: async (input) => { added.push([...input.memberIds]); return { ok: true, value: { roomId: input.roomId, name: 'x' } } }
    }
    const result = await runGroupTask({
      workflow: signalWorkflow,
      ledger: never,
      deps: { rooms: client, record: () => {}, now: time.now, sleep: time.sleep, pollMs: 100 }
    })
    expect(created[0]).not.toContain('bot-chief')
    expect(added).toContainEqual(['bot-chief'])
    // 监工只是监工：不算任何一棒，收口时 steps 里没有它。
    expect(result.steps.some((step) => step.actor === CHIEF_NAME)).toBe(false)
  })

  it('⑤b 与 postgen 同形（workflow.members 含主理人）：建群仍排除主理人（它不在步骤里），升级时才 addMembers', async () => {
    const time = clock()
    const created: string[][] = []
    const added: string[][] = []
    const chiefMembers: GroupTaskWorkflow = {
      ...signalWorkflow,
      lead: undefined,
      members: [{ id: '', name: CHIEF_NAME }, lead],
      each: undefined,
      steps: [{ actor: lead, deliverable: '一个数据', minChars: 1 }]
    }
    const client: HostRoomClient = {
      ...makeRooms({ replies: () => 0 }).client,
      readState: async () => ({ ok: true, value: { bots: [{ id: 'bot-a', name: lead.name }, { id: 'bot-chief', name: CHIEF_NAME }] } }),
      createRoom: async (input) => { created.push([...input.members]); return { ok: true, value: { roomId: 'room-1', name: input.name } } },
      addMembers: async (input) => { added.push([...input.memberIds]); return { ok: true, value: { roomId: input.roomId, name: 'x' } } }
    }
    await runGroupTask({
      workflow: chiefMembers,
      ledger: never,
      deps: { rooms: client, record: () => {}, now: time.now, sleep: time.sleep, pollMs: 100 }
    })
    expect(created[0]).not.toContain('bot-chief')
    expect(added).toContainEqual(['bot-chief'])
  })
})

/**
 * 升级消息发不出去时不许记成「已升级」（2026-12-14 真机：monitor 写 escalationCount=3，
 * 群里 0 条升级消息，读者以为小道童不理，其实平台根本没发出去）。
 */
describe('日志不回放（2026-12-14 真机：1.5 秒一遍的 progress-row 把真因盖住）', () => {
  it('同一行被反复读到 → group-task-progress-row 只打一次，不是每轮一遍', async () => {
    const time = clock()
    const logs: string[] = []
    // 同一个群、同一行，每一轮都读到它（真实群就是这样：行不会消失）。
    const { client } = makeRooms({ replies: () => 0, rows: () => [{ botId: lead.id, name: lead.name, text: '开跑', time: '2026-12-14T16:00:00.000Z' }] })
    const neverLedger: GroupTaskLedger = { ...ledger, settled: () => ({ settled: false, reason: '还没结算' }) }
    await runGroupTask({
      workflow: { ...workflow, stallMs: 10 * 60_000, hardLimitMs: 20 * 60_000 },
      ledger: neverLedger,
      deps: {
        rooms: client,
        now: time.now,
        sleep: time.sleep,
        pollMs: 100,
        log: (event: string) => { if (event === 'group-task-progress-row') logs.push(event) }
      }
    })
    // 轮询跑了好几轮（waiting 至少 2 次），这一行只该出现一次。
    expect(logs).toHaveLength(1)
  })
})

describe('升级只算真发出去的（2026-12-14 真机）', () => {
  const neverLedger: GroupTaskLedger = { ...ledger, settled: () => ({ settled: false, reason: '审稿还没给结论' }) }
  const signalWorkflow: GroupTaskWorkflow = { ...workflow, stallMs: 10 * 60_000, hardLimitMs: 20 * 60_000 }

  const driveWithPostFailure = async (postFails: boolean) => {
    const time = clock()
    const revisions: GroupTaskRecordRevision[] = []
    const posts: string[] = []
    const logs: Array<{ event: string; fields?: Record<string, unknown> }> = []
    const base = makeRooms({ replies: () => 0, rows: (poll) => (poll === 1 ? [{ botId: lead.id, name: lead.name, text: '开跑' }] : []) })
    const client: HostRoomClient = {
      ...base.client,
      postMessage: async ({ text }) => {
        posts.push(text)
        // 开场那条照常成功；升级那条按开关失败。
        if (postFails && text.includes(`@${CHIEF_NAME}`)) return { ok: false, reason: 'send-refused: bot/refused · This group chat is paused' }
        return { ok: true, value: null }
      }
    }
    await runGroupTask({
      workflow: signalWorkflow,
      ledger: neverLedger,
      deps: {
        rooms: client,
        record: (_run: GroupTaskRun, revision: GroupTaskRecordRevision) => { revisions.push(revision) },
        now: time.now,
        sleep: time.sleep,
        pollMs: 100,
        log: (event: string, fields?: Record<string, unknown>) => logs.push({ event, ...(fields === undefined ? {} : { fields }) })
      }
    })
    return { revisions, posts, logs }
  }

  it('① 升级消息发不出去 → escalationCount 不加、写下 lastEscalationError、日志带 reason', async () => {
    const { revisions, logs } = await driveWithPostFailure(true)
    const monitors = revisions.map((revision) => revision.monitor).filter((monitor) => monitor !== undefined)
    expect(monitors.some((monitor) => monitor.escalationCount > 0)).toBe(false)
    const failed = monitors.find((monitor) => (monitor.lastEscalationError ?? '') !== '')
    expect(failed?.lastEscalationError).toContain('send-refused')
    const escalatedLog = logs.find((entry) => entry.event === 'group-task-escalated')
    expect(escalatedLog?.fields?.ok).toBe(false)
    expect(String(escalatedLog?.fields?.reason)).toContain('send-refused')
  })

  it('② 升级消息发得出去 → escalationCount=1、lastEscalatedAt 有值、群里真的多一条 @主理人', async () => {
    const { revisions, posts } = await driveWithPostFailure(false)
    const monitors = revisions.map((revision) => revision.monitor).filter((monitor) => monitor !== undefined)
    const escalated = monitors.find((monitor) => monitor.escalationCount > 0)
    expect(escalated?.escalationCount).toBe(1)
    expect(escalated?.lastEscalatedAt).not.toBeNull()
    expect(posts.some((text) => text.includes(`@${CHIEF_NAME}`))).toBe(true)
  })
})

describe('R2 按棒新上下文（2026-12-26 §9.38.2：wakeNextStep 钩子）', () => {
  const seed = '交接包X'
  const hooked: GroupTaskWorkflow = {
    ...workflow,
    each: undefined,
    steps: [
      { actor: lead, deliverable: '初判：能', minChars: 1 },
      { actor: second, deliverable: '选观点：第 1 条', minChars: 1 }
    ],
    markerStepOf: (data) => data.includes('初判') ? '初判' : data.includes('选观点') ? '选观点' : undefined,
    wakeNextStep: ({ stepIndex }) => (stepIndex === 1 ? { text: seed } : undefined)
  }
  const makeWrappedRooms = (mode: 'ok' | 'skipped', workKeyRef: { value: string }) => {
    const base = makeRooms({
      replies: () => 0,
      rows: (poll) => {
        if (poll === 1) {
          return [
            // ack（无标记）只作聊天/监看，不填槽、不推进（R2）。
            { botId: lead.id, name: lead.name, text: '收到，我这一棒负责初判：先读本棒规则和常驻核心。' },
            { botId: lead.id, name: lead.name, text: '【初判】能' }
          ]
        }
        if (poll === 2) {
          return [
            { botId: second.id, name: second.name, text: `@${second.name} ${seed}` },
            { botId: second.id, name: second.name, text: '【选观点】第 1 条' }
          ]
        }
        return []
      }
    })
    const order: string[] = []
    const newParts: Array<readonly string[]> = []
    let polls = 0
    const client: HostRoomClient = {
      ...base.client,
      postMessage: async (input) => { order.push('post'); return await base.client.postMessage(input) },
      groupNewPart: async (input) => {
        newParts.push(input.botIds ?? [])
        order.push(`new-part:${(input.botIds ?? []).join(',')}`)
        const ids = input.botIds ?? []
        return {
          ok: true,
          value: {
            roomId: input.roomId,
            switched: mode === 'ok' ? ids.map((botId) => ({ botId, name: '' })) : [],
            alreadyClean: [],
            skipped: mode === 'ok' ? [] : ids.map((botId) => ({ botId, name: '', reason: 'busy' }))
          }
        }
      },
      // R2 只认显式 submit_delivery：这一单的交付走工具提交，群里的标记消息只作监看（§9.39.3）。
      progress: async (roomId) => {
        polls += 1
        if (polls === 1) submitGroupTaskDelivery({ workKey: workKeyRef.value, step: '初判', content: '【初判】能' })
        if (polls === 2) submitGroupTaskDelivery({ workKey: workKeyRef.value, step: '选观点', content: '【选观点】第 1 条' })
        return await base.client.progress(roomId)
      }
    }
    return { client, order, newParts, posts: base.posts }
  }

  it('步骤交付推进后：先对下一棒 groupNewPart，再发一条 @下一棒 + 交接 seed；seed 不算步骤', async () => {
    const workKeyRef = { value: '' }
    const rooms = makeWrappedRooms('ok', workKeyRef)
    const time = clock()
    const logs: Array<{ event: string; fields?: Record<string, unknown> }> = []
    const result = await runGroupTask({
      workflow: hooked, ledger,
      deps: { rooms: rooms.client, onWorkKey: (key) => { workKeyRef.value = key }, now: time.now, sleep: time.sleep, pollMs: 100, log: (event, fields) => logs.push({ event, ...(fields === undefined ? {} : { fields }) }) }
    })
    expect(result.ok).toBe(true)
    expect(rooms.newParts).toEqual([[second.id]])
    const seedIndex = rooms.order.indexOf(`new-part:${second.id}`)
    const seedPostIndex = rooms.posts.findIndex((text) => text === `@${second.name} ${seed}`)
    expect(seedIndex).toBeGreaterThanOrEqual(0)
    expect(seedPostIndex).toBeGreaterThanOrEqual(0)
    // 换段发生在发 seed 之前：最后一次 groupNewPart 出现在 seed post 之前。
    expect(rooms.order.lastIndexOf(`new-part:${second.id}`)).toBeLessThan(rooms.order.length - 1)
    // seed 文本进了房间，但不算任何一棒（注入的同文本行被排除）。
    expect(result.steps.map((step) => step.data)).toEqual(['【初判】能', '【选观点】第 1 条'])
    expect(result.steps.map((step) => step.data).join('\n')).not.toContain('收到，我这一棒负责')
  })

  it('groupNewPart skipped（忙）：只记 group-new-part-fallback 日志，照常发 seed，不丢步骤、不重试', async () => {
    const workKeyRef = { value: '' }
    const rooms = makeWrappedRooms('skipped', workKeyRef)
    const time = clock()
    const logs: Array<{ event: string; fields?: Record<string, unknown> }> = []
    const result = await runGroupTask({
      workflow: hooked, ledger,
      deps: { rooms: rooms.client, onWorkKey: (key) => { workKeyRef.value = key }, now: time.now, sleep: time.sleep, pollMs: 100, log: (event, fields) => logs.push({ event, ...(fields === undefined ? {} : { fields }) }) }
    })
    expect(result.ok).toBe(true)
    expect(rooms.newParts).toHaveLength(1)
    expect(rooms.posts).toContain(`@${second.name} ${seed}`)
    expect(logs.filter((line) => line.event === 'group-new-part-fallback')).toHaveLength(1)
    expect(result.steps.map((step) => step.data)).toEqual(['【初判】能', '【选观点】第 1 条'])
  })

  it('下一棒是 lateJoiner（苍鳞/墨鳞）也换段：groupNewPart 收到其宿主 id，不因不在 resolved.members 而跳过', async () => {
    const lateWorkflow: GroupTaskWorkflow = {
      ...workflow,
      each: undefined,
      members: [lead],
      lateJoiners: [second.name],
      steps: [
        { actor: lead, deliverable: '初判：能', minChars: 1 },
        { actor: second, deliverable: '选观点：第 1 条', minChars: 1 }
      ],
      markerStepOf: (data) => data.includes('初判') ? '初判' : data.includes('选观点') ? '选观点' : undefined,
      wakeNextStep: ({ stepIndex }) => (stepIndex === 1 ? { text: '交给晚加入的下一棒' } : undefined)
    }
    const base = makeRooms({
      bots: [lead, second],
      replies: () => 0,
      rows: (poll) => {
        if (poll === 1) return [{ botId: lead.id, name: lead.name, text: '【初判】能' }]
        if (poll === 2) return [{ botId: second.id, name: second.name, text: '【选观点】第 1 条' }]
        return []
      }
    })
    const newParts: Array<readonly string[]> = []
    let workKey = ''
    let polls = 0
    const client: HostRoomClient = {
      ...base.client,
      groupNewPart: async (input) => {
        newParts.push(input.botIds ?? [])
        return { ok: true, value: { roomId: input.roomId, switched: (input.botIds ?? []).map((botId) => ({ botId, name: '' })), alreadyClean: [], skipped: [] } }
      },
      progress: async (roomId) => {
        polls += 1
        if (polls === 1) submitGroupTaskDelivery({ workKey, step: '初判', content: '【初判】能' })
        if (polls === 2) submitGroupTaskDelivery({ workKey, step: '选观点', content: '【选观点】第 1 条' })
        return await base.client.progress(roomId)
      }
    }
    const time = clock()
    const result = await runGroupTask({ workflow: lateWorkflow, ledger, deps: { rooms: client, onWorkKey: (key) => { workKey = key }, now: time.now, sleep: time.sleep, pollMs: 100 } })
    expect(result.ok).toBe(true)
    expect(newParts).toEqual([[second.id]])
    expect(base.posts).toContain(`@${second.name} 交给晚加入的下一棒`)
  })

  it('R2 只认显式 submit 推进（ack 不推进）；显式 submit 刷新 monitor 进度不误报 stalled', async () => {
    const submitWorkflow: GroupTaskWorkflow = {
      ...hooked,
      stallMs: 700,
      hardLimitMs: 900,
      deadlineMs: 200,
      wakeNextStep: ({ stepIndex }) => (stepIndex === 1 ? { text: '交给下一棒' } : undefined)
    }
    const base = makeRooms({ replies: () => 0, rows: () => [] })
    let workKey = ''
    let polls = 0
    let t = 0
    const client: HostRoomClient = {
      ...base.client,
      progress: async () => {
        polls += 1
        if (polls === 3) {
          submitGroupTaskDelivery({ workKey, step: '初判', content: '能' })
        }
        return { ok: true, value: [{ callId: 'c1', replies: [], speaking: [] }] }
      }
    }
    const revisions: GroupTaskRecordRevision[] = []
    const result = await runGroupTask({
      workflow: submitWorkflow,
      ledger: { ...ledger, settled: () => ({ settled: false, reason: '还没交齐' }) },
      deps: {
        rooms: client,
        onWorkKey: (key) => { workKey = key },
        record: (_run, revision) => { revisions.push(revision) },
        now: () => t,
        sleep: async (ms) => { t += ms },
        pollMs: 100
      }
    })
    expect(result.ok).toBe(false)
    // 显式 submit 推进：step0 落槽、cursor 推进到 step1，并给下一棒发了 seed。
    expect(result.steps.map((step) => step.data)).toEqual(['能'])
    expect(base.posts.some((text) => text.includes(`@${second.name} 交给下一棒`))).toBe(true)
    // submit 刷新了 monitor 的最新进展：直到兜底收口都没有被误判 stalled。
    const monitorStates = revisions.map((revision) => revision.monitor?.state).filter((state) => state !== undefined)
    expect(monitorStates.length).toBeGreaterThan(0)
    expect(monitorStates).not.toContain('stalled')
  })

  it('R2 带标记的群消息也只进监看、不推进：显式 submit 才推进（§9.39.3 保留项）', async () => {
    const markedR2: GroupTaskWorkflow = {
      ...hooked,
      stallMs: 150,
      hardLimitMs: 250,
      deadlineMs: 200,
      wakeNextStep: ({ stepIndex }) => (stepIndex === 1 ? { text: '交给下一棒' } : undefined)
    }
    const base = makeRooms({
      replies: () => 0,
      rows: (poll) => (poll === 1 ? [{ botId: lead.id, name: lead.name, text: '【初判】能' }] : [])
    })
    let workKey = ''
    let polls = 0
    const postsAt: Array<{ text: string; poll: number }> = []
    const newParts: Array<readonly string[]> = []
    const client: HostRoomClient = {
      ...base.client,
      postMessage: async (input) => {
        postsAt.push({ text: input.text, poll: polls })
        return await base.client.postMessage(input)
      },
      groupNewPart: async (input) => {
        newParts.push(input.botIds ?? [])
        return { ok: true, value: { roomId: input.roomId, switched: (input.botIds ?? []).map((botId) => ({ botId, name: '' })), alreadyClean: [], skipped: [] } }
      },
      progress: async (roomId) => {
        polls += 1
        if (polls === 3) submitGroupTaskDelivery({ workKey, step: '初判', content: '显式交付' })
        return await base.client.progress(roomId)
      }
    }
    const revisions: GroupTaskRecordRevision[] = []
    const time = clock()
    const result = await runGroupTask({
      workflow: markedR2,
      ledger: { ...ledger, settled: () => ({ settled: false, reason: '还没交齐' }) },
      deps: {
        rooms: client,
        onWorkKey: (key) => { workKey = key },
        record: (_run, revision) => { revisions.push(revision) },
        now: time.now,
        sleep: time.sleep,
        pollMs: 100
      }
    })
    expect(result.ok).toBe(false)
    // 带标记的群消息没填槽：终态只有显式 submit 那一笔。
    expect(result.steps.map((step) => step.data)).toEqual(['显式交付'])
    // 带标记的消息没触发换段/seed；seed 只在 submit 之后发。
    const seedPosts = postsAt.filter((entry) => entry.text.includes(`@${second.name} 交给下一棒`))
    expect(seedPosts).toHaveLength(1)
    expect(seedPosts[0]!.poll).toBeGreaterThanOrEqual(3)
    expect(newParts).toEqual([[second.id]])
    // 带标记的群消息仍按 deliveryMarked 进监看：阈值内仍判 active，不是 stalled。
    const monitorStates = revisions.map((revision) => revision.monitor?.state).filter((state) => state !== undefined)
    expect(monitorStates[0]).toBe('active')
    expect(monitorStates).toContain('stalled')
  })

  it('旧工作流（无 wakeNextStep）带标记群消息仍按 marker 归步', async () => {
    const oldMarker: GroupTaskWorkflow = {
      ...workflow,
      each: undefined,
      steps: [
        { actor: lead, deliverable: '初判：能', minChars: 1 },
        { actor: second, deliverable: '选观点：第 1 条', minChars: 1 }
      ],
      markerStepOf: (data) => data.includes('初判') ? '初判' : data.includes('选观点') ? '选观点' : undefined
    }
    const { client } = makeRooms({
      replies: () => 0,
      rows: (poll) => {
        if (poll === 1) return [{ botId: lead.id, name: lead.name, text: '【初判】能' }]
        if (poll === 2) return [{ botId: second.id, name: second.name, text: '【选观点】第 1 条' }]
        return []
      }
    })
    const time = clock()
    const result = await runGroupTask({ workflow: oldMarker, ledger, deps: { rooms: client, now: time.now, sleep: time.sleep, pollMs: 100 } })
    expect(result.ok).toBe(true)
    expect(result.steps.map((step) => step.data)).toEqual(['【初判】能', '【选观点】第 1 条'])
  })
})

describe('当前棒 cursor（2026-12-23：we-media 的 payload.currentStep 只读它）', () => {
  it('running 快照带正在等的那一棒，交一棒推到下一棒；终态不带 cursor', async () => {
    const seen: Array<{ status: GroupTaskRecordRevision['status']; cursor: number | undefined; hasCursor: boolean }> = []
    // 第一轮只交第一棒，第二轮第二棒也交：能看到 cursor 0 → 1，然后收口。
    const { client } = makeRooms({ replies: (poll) => (poll === 1 ? 1 : poll >= 2 ? 2 : 0) })
    const time = clock()
    const result = await runGroupTask({
      workflow,
      ledger,
      deps: {
        rooms: client,
        record: (run, revision) => { seen.push({ status: revision.status, cursor: run.cursor, hasCursor: 'cursor' in run }) },
        now: time.now,
        sleep: time.sleep,
        pollMs: 100
      }
    })
    expect(result.ok).toBe(true)
    const running = seen.filter((entry) => entry.status === 'running')
    // 开跑两版都在等第 0 棒；第一棒交完那版切到第 1 棒。
    expect(running.map((entry) => entry.cursor)).toEqual([0, 0, 1])
    expect(running.every((entry) => entry.hasCursor)).toBe(true)
    // 终态（记录与返回值）都不带 cursor，不猜下一棒。
    const terminal = seen.filter((entry) => entry.status !== 'running')
    expect(terminal.length).toBeGreaterThan(0)
    expect(terminal.every((entry) => entry.cursor === undefined && !entry.hasCursor)).toBe(true)
    expect(result.cursor).toBeUndefined()
    expect('cursor' in result).toBe(false)
  })

  it('业务 finish 直接收口：终态快照同样清掉 cursor', async () => {
    const finishLedger: GroupTaskLedger = { ...ledger, finish: () => ({ status: 'succeeded', detail: '业务说完就完', push: { title: '标题', body: '正文' } }) }
    const terminals: Array<{ cursor: number | undefined; hasCursor: boolean }> = []
    const { client } = makeRooms({ replies: () => 0 })
    const time = clock()
    await runGroupTask({
      workflow,
      ledger: finishLedger,
      deps: {
        rooms: client,
        record: (run, revision) => { if (revision.status !== 'running') terminals.push({ cursor: run.cursor, hasCursor: 'cursor' in run }) },
        now: time.now,
        sleep: time.sleep,
        pollMs: 100
      }
    })
    expect(terminals).toEqual([{ cursor: undefined, hasCursor: false }])
  })
})


describe('§9.35 步骤归属与成品步覆盖保护', () => {
  it('主理人带【正文】/【标题】标记的派工交接话不写入/覆盖别人那一棒', async () => {
    const markerWorkflow: GroupTaskWorkflow = {
      ...workflow,
      steps: [
        { actor: lead, deliverable: '初判：能发吗', minChars: 4 },
        { actor: second, deliverable: '正文：写正文', minChars: 4 },
        { actor: second, deliverable: '标题：写标题', minChars: 4 }
      ],
      markerStepOf: (data) => data.startsWith('初判：')
        ? '初判'
        : data.startsWith('【正文】')
          ? '正文'
          : data.startsWith('【标题】')
            ? '标题'
            : undefined
    }
    const validBody = `【正文】\n${'稿'.repeat(220)}`
    const validTitle = '【标题】算力新高不是利好，是成本线在抬'
    const rows = () => [
      { botId: lead.id, name: lead.name, text: '初判：能发，素材够。', time: '2026-12-25T15:00:00.000Z' },
      { botId: second.id, name: second.name, text: validBody, time: '2026-12-25T15:01:00.000Z' },
      { botId: lead.id, name: lead.name, text: '【正文】已收到。@酉鸡 · 开盘钟楼 请接着交【标题】：交 3 个候选，自己选一条。', time: '2026-12-25T15:02:00.000Z' },
      { botId: second.id, name: second.name, text: validTitle, time: '2026-12-25T15:03:00.000Z' },
      { botId: lead.id, name: lead.name, text: '【标题】收到，这一棒交【标题】：我会先按正文拟出三个候选，核对后再选。', time: '2026-12-25T15:04:00.000Z' }
    ]
    const { client } = makeRooms({ replies: () => 0, rows: (poll) => poll < 2 ? [] : rows() })
    const time = clock()
    const result = await runGroupTask({ workflow: markerWorkflow, ledger, deps: { rooms: client, now: time.now, sleep: time.sleep, pollMs: 100 } })
    expect(result.ok).toBe(true)
    const bodyStep = result.steps.find((step) => step.index === 1)!
    const titleStep = result.steps.find((step) => step.index === 2)!
    expect(bodyStep.data).toBe(validBody)
    expect(bodyStep.actor).toBe(second.name)
    expect(titleStep.data).toBe(validTitle)
    expect(titleStep.actor).toBe(second.name)
  })

  const guardedBodyWorkflow = (): GroupTaskWorkflow => {
    const bodyOf = (data: string): string => data.replace(/^【正文】\s*/u, '').trim()
    return {
      ...workflow,
      steps: [{ actor: second, deliverable: '正文：写正文', minChars: 4 }],
      markerStepOf: (data) => data.startsWith('【正文】') ? '正文' : undefined,
      canReplaceStepOf: ({ previous, next }) => !(bodyOf(previous.data).length >= 200 && bodyOf(next.data).length < 200)
    }
  }
  const valid1 = `【正文】\n${'旧'.repeat(220)}`
  const handover = '【正文】已收到。@酉鸡 请接着交【标题】：交 3 个候选，自己选一条。'
  const valid2 = `【正文】\n${'新'.repeat(220)}`

  it('已有有效成品时同棒交接话不覆盖（业务覆盖守卫）', async () => {
    const rows = () => [
      { botId: second.id, name: second.name, text: valid1, time: '2026-12-25T16:00:00.000Z' },
      { botId: second.id, name: second.name, text: handover, time: '2026-12-25T16:01:00.000Z' }
    ]
    const { client } = makeRooms({ replies: () => 0, rows: (poll) => poll < 2 ? [] : rows() })
    const time = clock()
    const result = await runGroupTask({ workflow: guardedBodyWorkflow(), ledger, deps: { rooms: client, now: time.now, sleep: time.sleep, pollMs: 100 } })
    expect(result.ok).toBe(true)
    expect(result.steps[0]?.data).toBe(valid1)
  })

  it('同棒新的有效成品可覆盖旧成品', async () => {
    const rows = () => [
      { botId: second.id, name: second.name, text: valid1, time: '2026-12-25T16:00:00.000Z' },
      { botId: second.id, name: second.name, text: valid2, time: '2026-12-25T16:01:00.000Z' }
    ]
    const { client } = makeRooms({ replies: () => 0, rows: (poll) => poll < 2 ? [] : rows() })
    const time = clock()
    const result = await runGroupTask({ workflow: guardedBodyWorkflow(), ledger, deps: { rooms: client, now: time.now, sleep: time.sleep, pollMs: 100 } })
    expect(result.ok).toBe(true)
    expect(result.steps[0]?.data).toBe(valid2)
  })

  it('回读重放也校验带标记消息的说话人归属', async () => {
    const specs = [
      { actor: lead, deliverable: '初判：能发吗', minChars: 4 },
      { actor: second, deliverable: '正文：写正文', minChars: 4 }
    ]
    const rooms = {
      progress: async () => ({
        ok: true as const,
        value: [{ callId: 'c1', speaking: [], replies: [
          { botId: second.id, name: second.name, text: valid1, time: '2026-12-25T17:00:00.000Z' },
          { botId: lead.id, name: lead.name, text: handover, time: '2026-12-25T17:01:00.000Z' }
        ] }]
      })
    }
    const replayed = await replayStepsOf({
      rooms, roomId: 'room-1', specs, started: 0,
      speakerOf: (row) => (row as { name?: string }).name ?? '',
      markerStepOf: (data) => data.startsWith('【正文】') ? '正文' : undefined
    })
    expect(replayed?.[1]?.actor).toBe(second.name)
    expect(replayed?.[1]?.data).toBe(valid1)
  })
})

describe('§9.42 走不下去自动判失败（PRD v67/A126）', () => {
  const twoStepWorkflow = (extra: Partial<GroupTaskWorkflow> = {}): GroupTaskWorkflow => ({
    ...workflow,
    each: undefined,
    steps: [
      { actor: lead, deliverable: '初判：能不能发', minChars: 1 },
      { actor: second, deliverable: '选观点：第 1 条', minChars: 1 }
    ],
    ...extra
  })
  const neverSettled: GroupTaskLedger = { ...ledger, settled: () => ({ settled: false, reason: '还没交齐' }) }

  it('同一棒连续 3 次结构拒绝 → 自动 failed；2 次不触发', async () => {
    const makeClient = (rejects: number) => {
      const base = makeRooms({ replies: () => 0, rows: () => [] })
      let workKey = ''
      let polls = 0
      const client: HostRoomClient = {
        ...base.client,
        progress: async (roomId) => {
          polls += 1
          if (polls <= rejects) submitGroupTaskDelivery({ workKey, step: '选观点', content: '抢着交下一棒' })
          return await base.client.progress(roomId)
        }
      }
      return { client, getWorkKey: () => workKey, setWorkKey: (key: string) => { workKey = key } }
    }
    const time = clock()
    const three = makeClient(3)
    const failed = await runGroupTask({
      workflow: twoStepWorkflow({ deadlineMs: 200, hardLimitMs: 10_000, stallMs: 30 * 60_000 }),
      ledger: neverSettled,
      deps: { rooms: three.client, onWorkKey: three.setWorkKey, now: time.now, sleep: time.sleep, pollMs: 100 }
    })
    expect(failed.ok).toBe(false)
    expect(failed.detail).toBe('卡在初判：提交步骤名不被认可（连续 3 次被拒）')
    expect(failed.stuckAt).toEqual({ who: lead.name, step: '初判' })
    expect(failed.steps).toHaveLength(0)

    const time2 = clock()
    const two = makeClient(2)
    const notYet = await runGroupTask({
      workflow: twoStepWorkflow({ deadlineMs: 200, hardLimitMs: 260, stallMs: 30 * 60_000 }),
      ledger: neverSettled,
      deps: { rooms: two.client, onWorkKey: two.setWorkKey, now: time2.now, sleep: time2.sleep, pollMs: 100 }
    })
    expect(notYet.ok).toBe(false)
    expect(notYet.detail).toContain('兜底上限')
    expect(notYet.detail).not.toContain('连续 3 次被拒')
  })

  it('成功交付后计数清零：先拒 2 次、交成功后下一棒再拒 2 次也不误判', async () => {
    const base = makeRooms({ replies: () => 0, rows: () => [] })
    let workKey = ''
    let polls = 0
    const client: HostRoomClient = {
      ...base.client,
      progress: async (roomId) => {
        polls += 1
        if (polls <= 2) submitGroupTaskDelivery({ workKey, step: '选观点', content: '抢着交下一棒' })
        if (polls === 3) submitGroupTaskDelivery({ workKey, step: '初判', content: '能' })
        if (polls === 4 || polls === 5) submitGroupTaskDelivery({ workKey, step: '选观点', content: '   ' })
        return await base.client.progress(roomId)
      }
    }
    const time = clock()
    const result = await runGroupTask({
      workflow: twoStepWorkflow({ deadlineMs: 200, hardLimitMs: 500, stallMs: 30 * 60_000 }),
      ledger: neverSettled,
      deps: { rooms: client, onWorkKey: (key) => { workKey = key }, now: time.now, sleep: time.sleep, pollMs: 100 }
    })
    expect(result.steps.map((step) => step.data)).toEqual(['能'])
    expect(result.ok).toBe(false)
    expect(result.detail).toContain('兜底上限')
    expect(result.detail).not.toContain('连续 3 次被拒')
  })

  it('同一棒 20 分钟无新交付且没人在写 → 自动 failed，detail 写清卡在哪棒', async () => {
    const { client } = makeRooms({ replies: () => 0, rows: () => [] })
    const time = clock()
    const result = await runGroupTask({
      workflow: twoStepWorkflow({ deadlineMs: 60_000, hardLimitMs: 30 * 60_000, stallMs: 30 * 60_000 }),
      ledger: neverSettled,
      deps: { rooms: client, now: time.now, sleep: time.sleep, pollMs: 60_000 }
    })
    expect(result.ok).toBe(false)
    expect(result.detail).toBe('卡在初判：20 分钟无新交付，没人在写')
    expect(result.stuckAt).toEqual({ who: lead.name, step: '初判' })
    expect(result.seconds).toBe(20 * 60)
  })

  it('长在途 22 分钟后停写不立刻误杀：从停写（最后活动）起再满 20 分钟无活动才 failed', async () => {
    const { client } = makeRooms({
      replies: () => 0,
      rows: () => [],
      speaking: (poll) => poll <= 22 ? [lead.name] : []
    })
    const time = clock()
    const result = await runGroupTask({
      workflow: twoStepWorkflow({ deadlineMs: 60_000, hardLimitMs: 60 * 60_000, stallMs: 60 * 60_000 }),
      ledger: neverSettled,
      deps: { rooms: client, now: time.now, sleep: time.sleep, pollMs: 60_000 }
    })
    expect(result.ok).toBe(false)
    expect(result.detail).toBe('卡在初判：20 分钟无新交付，没人在写')
    // 第 22 分钟还在写（算活动）→ 停写后再满 20 分钟才判，不是停写当分钟就判。
    expect(result.seconds).toBe(42 * 60)
  })

  it('新状态行/新消息算真实活动：第 10 分钟有新行 → 计时从 10 起算，第 30 分钟才 failed', async () => {
    const { client } = makeRooms({
      replies: () => 0,
      rows: (poll) => poll === 10
        ? [{ botId: lead.id, name: lead.name, kind: 'started', text: '' }]
        : []
    })
    const time = clock()
    const result = await runGroupTask({
      workflow: twoStepWorkflow({ deadlineMs: 60_000, hardLimitMs: 60 * 60_000, stallMs: 60 * 60_000 }),
      ledger: neverSettled,
      deps: { rooms: client, now: time.now, sleep: time.sleep, pollMs: 60_000 }
    })
    expect(result.ok).toBe(false)
    expect(result.detail).toBe('卡在初判：20 分钟无新交付，没人在写')
    expect(result.seconds).toBe(30 * 60)
  })

  it('真实 submit_delivery 通道未接线路径：唯一在跑单记 platform-not-wired → 运行时自动 failed 具名', async () => {
    setSubmitDeliveryPorts(null)
    const base = makeRooms({ replies: () => 0, rows: () => [], speaking: () => [lead.name] })
    let workKey = ''
    let polls = 0
    const tool = createSubmitDeliveryTool({ now: () => 0 })
    const client: HostRoomClient = {
      ...base.client,
      progress: async (roomId) => {
        polls += 1
        if (polls === 1) await tool.call({ order: workKey, step: '初判', content: '能' })
        return await base.client.progress(roomId)
      }
    }
    const time = clock()
    const result = await runGroupTask({
      workflow: twoStepWorkflow({ deadlineMs: 200, hardLimitMs: 10 * 60_000, stallMs: 30 * 60_000 }),
      ledger: neverSettled,
      deps: { rooms: client, onWorkKey: (key) => { workKey = key }, now: time.now, sleep: time.sleep, pollMs: 100 }
    })
    expect(result.ok).toBe(false)
    expect(result.detail).toBe('卡在初判：平台提交通道未接线（不可重试）')
    expect(result.seconds).toBeLessThan(20 * 60)
  })

  it('确定性终态阻塞走既有 giveUp 出口：立即 failed 具名原因，不等 20 分钟也不被自动失败覆盖', async () => {
    const reason = '卡在正文：工具预算被拒且重试仍拒（配额用尽）'
    const blockedLedger: GroupTaskLedger = {
      ...neverSettled,
      settled: () => ({ settled: false, giveUp: true, reason })
    }
    const { client } = makeRooms({ replies: () => 0, rows: () => [] })
    const time = clock()
    const result = await runGroupTask({
      workflow: twoStepWorkflow(),
      ledger: blockedLedger,
      deps: { rooms: client, now: time.now, sleep: time.sleep, pollMs: 100 }
    })
    expect(result.ok).toBe(false)
    expect(result.detail).toBe(reason)
    expect(result.seconds).toBeLessThan(20 * 60)
  })

  it('中途有成功交付重置无进展计时：从交付起满 20 分钟才判，卡点换成下一棒', async () => {
    const base = makeRooms({ replies: () => 0, rows: () => [] })
    let workKey = ''
    let polls = 0
    const client: HostRoomClient = {
      ...base.client,
      progress: async (roomId) => {
        polls += 1
        if (polls === 5) submitGroupTaskDelivery({ workKey, step: '初判', content: '能' })
        return await base.client.progress(roomId)
      }
    }
    const time = clock()
    const result = await runGroupTask({
      workflow: twoStepWorkflow({ deadlineMs: 60_000, hardLimitMs: 30 * 60_000, stallMs: 30 * 60_000 }),
      ledger: neverSettled,
      deps: { rooms: client, onWorkKey: (key) => { workKey = key }, now: time.now, sleep: time.sleep, pollMs: 60_000 }
    })
    expect(result.ok).toBe(false)
    expect(result.detail).toBe('卡在选观点：20 分钟无新交付，没人在写')
    expect(result.stuckAt).toEqual({ who: second.name, step: '选观点' })
    expect(result.seconds).toBe(25 * 60)
  })

  it.each(['已发布', '成稿'])('业务已有 %s 事实时不改成 failed（优先按业务收口成功）', async (label) => {
    const base = makeRooms({ replies: () => 0, rows: () => [] })
    let workKey = ''
    let done = false
    const client: HostRoomClient = {
      ...base.client,
      progress: async (roomId) => {
        const rejection = submitGroupTaskDelivery({ workKey, step: '选观点', content: '抢着交下一棒' })
        if (rejection.ok === false) {
          // 第 3 次被拒的同时，业务侧已有成稿/已发布事实。
          if ((groupTaskRejectionOf(workKey)?.count ?? 0) >= 3) done = true
        }
        return await base.client.progress(roomId)
      }
    }
    const priorityLedger: GroupTaskLedger = {
      ...neverSettled,
      finish: () => done ? { status: 'succeeded' as const, detail: label } : undefined
    }
    const time = clock()
    let rejectCount = 0
    const trackingClient: HostRoomClient = {
      ...client,
      progress: async (roomId) => {
        rejectCount += 1
        return await client.progress(roomId)
      }
    }
    const result = await runGroupTask({
      workflow: twoStepWorkflow({ deadlineMs: 200, hardLimitMs: 10_000, stallMs: 30 * 60_000 }),
      ledger: priorityLedger,
      deps: { rooms: trackingClient, onWorkKey: (key) => { workKey = key }, now: time.now, sleep: time.sleep, pollMs: 100 }
    })
    expect(rejectCount).toBeGreaterThanOrEqual(1)
    expect(result.ok).toBe(true)
    expect(result.detail).toBe(label)
  })
})


describe('§9.50 终审不过待改稿：redoPending 拦截误报与运行时优先 redo', () => {
  const redoWorkflow = (): GroupTaskWorkflow => ({
    ...workflow,
    each: undefined,
    steps: [
      { actor: lead, deliverable: '初判：能不能发', minChars: 1 },
      { actor: second, deliverable: '正文：整篇', minChars: 1 },
      { actor: lead, deliverable: '终审：过不过', minChars: 1 }
    ]
  })
  const reviewDataOf = (run: GroupTaskRun): string => run.steps.find((step) => step.name === '终审')?.data ?? ''
  const redoCountOf = (run: GroupTaskRun): number => (run.redoSteps ?? []).filter((index) => index === 1).length
  const redoLedgerOf = (options: Readonly<{ settledGivesRedo: boolean; terminalFinishFailed?: boolean }>): GroupTaskLedger => ({
    ...ledger,
    redoPending: (run) => {
      const review = reviewDataOf(run)
      return review.includes('不过') && redoCountOf(run) < 3
        ? { stepIndex: 1, stepName: '正文', reason: '审稿打回，等改稿后再审' }
        : undefined
    },
    settled: (run) => {
      const review = reviewDataOf(run)
      if (review.includes('不过')) {
        if (redoCountOf(run) < 3) {
          return options.settledGivesRedo
            ? { settled: false, redo: 1, reason: '审稿打回，等改稿后再审' }
            : { settled: false, reason: '审稿打回，等改稿后再审' }
        }
        return { settled: false, reason: '终审退回改稿 3 轮后仍未通过' }
      }
      if (review.includes('过') || review.includes('不发')) return { settled: true }
      return { settled: false, reason: '还没交齐' }
    },
    finish: (run) => {
      if (options.terminalFinishFailed !== true) return undefined
      if (!reviewDataOf(run).includes('不过') || redoCountOf(run) < 3) return undefined
      return { status: 'failed', detail: '终审退回改稿 3 轮后仍未通过：改正文第 3 处（审稿人：巳蛇）' }
    }
  })

  it('同轮终审不过→report_finished(failed) 被拒 redo-pending（不写报告/不记报告人/不收口），改稿重审过', async () => {
    forgetReportedFinishesForTest()
    const base = makeRooms({ replies: () => 0, rows: () => [] })
    const reportTool = createReportFinishedTool({})
    let reportResult: Awaited<ReturnType<typeof reportTool.call>> | undefined
    let workKey = ''
    let polls = 0
    const client: HostRoomClient = {
      ...base.client,
      progress: async (roomId) => {
        polls += 1
        if (polls === 1) submitGroupTaskDelivery({ workKey, step: '初判', content: '能' })
        if (polls === 2) submitGroupTaskDelivery({ workKey, step: '正文', content: '第一版正文' })
        if (polls === 3) {
          submitGroupTaskDelivery({ workKey, step: '终审', content: '不过：改正文第 3 段' })
          // 同轮马上误报 failed（终审交付可能尚未被轮询落位）。
          reportResult = await reportTool.call({ status: 'failed', detail: '走不下去', order: workKey, reportedBy: '巳蛇' })
        }
        if (polls === 4) submitGroupTaskDelivery({ workKey, step: '正文', content: '改好的正文' })
        if (polls === 5) submitGroupTaskDelivery({ workKey, step: '终审', content: '过' })
        return await base.client.progress(roomId)
      }
    }
    const time = clock()
    const revisions: GroupTaskRecordRevision[] = []
    const pushed: GroupTaskFinish[] = []
    const result = await runGroupTask({
      workflow: redoWorkflow(),
      ledger: redoLedgerOf({ settledGivesRedo: true }),
      deps: {
        rooms: client, onWorkKey: (key) => { workKey = key },
        record: (_run, revision) => { revisions.push(revision) }, push: (finish) => { pushed.push(finish.finish) },
        now: time.now, sleep: time.sleep, pollMs: 100
      }
    })
    expect(reportResult?.isError).toBe(true)
    expect(reportResult?.structuredContent as Record<string, unknown>).toMatchObject({
      ok: false, reason: 'redo-pending', order: workKey, redo: { stepIndex: 1, stepName: '正文' }
    })
    const reportText = ((reportResult?.content as Array<{ text?: string }> | undefined)?.[0]?.text) ?? ''
    expect(reportText).toContain(REPORT_FINISHED_REDO_PENDING)
    // 不写报告、不收口：后续改稿能进、复审能过。
    expect(reportedFinishOf(workKey)).toBeUndefined()
    expect(result.ok).toBe(true)
    expect(result.steps.map((step) => step.data)).toEqual(['能', '改好的正文', '过'])
    expect(revisions.at(-1)?.status).toBe('succeeded')
    expect(revisions.some((revision) => revision.status === 'failed')).toBe(false)
    expect(pushed).toHaveLength(0)
  })

  it('已有 failed 上报与 redoPending 冲突：运行时丢弃旧 failed、优先退回改稿，改完复审过、不推失败', async () => {
    forgetReportedFinishesForTest()
    const base = makeRooms({ replies: () => 0, rows: () => [] })
    let workKey = ''
    let polls = 0
    const client: HostRoomClient = {
      ...base.client,
      progress: async (roomId) => {
        polls += 1
        if (polls === 1) submitGroupTaskDelivery({ workKey, step: '初判', content: '能' })
        if (polls === 2) submitGroupTaskDelivery({ workKey, step: '正文', content: '第一版正文' })
        if (polls === 3) {
          submitGroupTaskDelivery({ workKey, step: '终审', content: '不过：改正文第 3 段' })
          // 模拟已登记的旧 failed 上报（拦截上线前/同轮旧报告）。
          reportGroupTaskFinished(workKey, { status: 'failed', detail: '旧误报' })
        }
        if (polls === 4) submitGroupTaskDelivery({ workKey, step: '正文', content: '改好的正文' })
        if (polls === 5) submitGroupTaskDelivery({ workKey, step: '终审', content: '过' })
        return await base.client.progress(roomId)
      }
    }
    const time = clock()
    const revisions: GroupTaskRecordRevision[] = []
    const pushed: GroupTaskFinish[] = []
    const logs: string[] = []
    // settled 不主动给 redo，验证运行时按 redoPending 优先退回（finish 仍会读到旧 failed 上报）。
    const ledger: GroupTaskLedger = {
      ...redoLedgerOf({ settledGivesRedo: false }),
      finish: (run) => {
        const reported = reportedFinishOf(run.workKey)
        return reported === undefined
          ? undefined
          : { status: reported.status, detail: reported.detail, push: { title: '', body: reported.detail } }
      }
    }
    const result = await runGroupTask({
      workflow: redoWorkflow(),
      ledger,
      deps: {
        rooms: client, onWorkKey: (key) => { workKey = key },
        record: (_run, revision) => { revisions.push(revision) }, push: (finish) => { pushed.push(finish.finish) },
        log: (event) => { logs.push(event) },
        now: time.now, sleep: time.sleep, pollMs: 100
      }
    })
    expect(logs).toContain('group-task-finish-ignored-redo-pending')
    expect(reportedFinishOf(workKey)).toBeUndefined()
    expect(result.ok).toBe(true)
    expect(result.steps.map((step) => step.data)).toEqual(['能', '改好的正文', '过'])
    expect(revisions.some((revision) => revision.status === 'failed')).toBe(false)
    expect(pushed).toHaveLength(0)
  })

  it('平台终态阻塞优先于 redoPending：真实 submit_delivery 未接线自动 failed，不被待改稿盖住', async () => {
    setSubmitDeliveryPorts(null)
    const base = makeRooms({ replies: () => 0, rows: () => [] })
    const submitTool = createSubmitDeliveryTool({ now: () => 0 })
    let workKey = ''
    let polls = 0
    const client: HostRoomClient = {
      ...base.client,
      progress: async (roomId) => {
        polls += 1
        if (polls === 1) await submitTool.call({ order: workKey, step: '初判', content: '能' })
        return await base.client.progress(roomId)
      }
    }
    const time = clock()
    const result = await runGroupTask({
      workflow: redoWorkflow(),
      ledger: { ...ledger, redoPending: () => ({ stepIndex: 1, stepName: '正文', reason: '等改稿' }), settled: () => ({ settled: false, reason: '等改稿' }) },
      deps: { rooms: client, onWorkKey: (key) => { workKey = key }, now: time.now, sleep: time.sleep, pollMs: 100 }
    })
    expect(result.ok).toBe(false)
    expect(result.detail).toBe('卡在初判：平台提交通道未接线（不可重试）')
  })

  it('终审退回改稿 3 轮后仍不过才终局 failed 并推一次失败；前两轮不推失败', async () => {
    forgetReportedFinishesForTest()
    const base = makeRooms({ replies: () => 0, rows: () => [] })
    let workKey = ''
    let polls = 0
    const client: HostRoomClient = {
      ...base.client,
      progress: async (roomId) => {
        polls += 1
        if (polls === 1) submitGroupTaskDelivery({ workKey, step: '初判', content: '能' })
        if (polls === 2) submitGroupTaskDelivery({ workKey, step: '正文', content: '正文 v1' })
        if (polls === 3) submitGroupTaskDelivery({ workKey, step: '终审', content: '不过：改正文第 1 处' })
        if (polls === 4) submitGroupTaskDelivery({ workKey, step: '正文', content: '正文 v2' })
        if (polls === 5) submitGroupTaskDelivery({ workKey, step: '终审', content: '不过：改正文第 2 处' })
        if (polls === 6) submitGroupTaskDelivery({ workKey, step: '正文', content: '正文 v3' })
        if (polls === 7) submitGroupTaskDelivery({ workKey, step: '终审', content: '不过：改正文第 3 处' })
        if (polls === 8) submitGroupTaskDelivery({ workKey, step: '正文', content: '正文 v4' })
        if (polls === 9) submitGroupTaskDelivery({ workKey, step: '终审', content: '不过：改正文第 3 处' })
        return await base.client.progress(roomId)
      }
    }
    const time = clock()
    const revisions: GroupTaskRecordRevision[] = []
    const pushed: GroupTaskFinish[] = []
    const result = await runGroupTask({
      workflow: redoWorkflow(),
      ledger: redoLedgerOf({ settledGivesRedo: true, terminalFinishFailed: true }),
      deps: {
        rooms: client, onWorkKey: (key) => { workKey = key },
        record: (_run, revision) => { revisions.push(revision) }, push: (finish) => { pushed.push(finish.finish) },
        now: time.now, sleep: time.sleep, pollMs: 100
      }
    })
    expect(result.ok).toBe(false)
    expect(result.detail).toContain('3 轮')
    expect(revisions.filter((revision) => revision.status === 'failed')).toHaveLength(1)
    expect(pushed).toHaveLength(1)
    expect(pushed[0]?.status).toBe('failed')
  })

  it('终审「不发」按成功收口：不 failed、不推失败', async () => {
    forgetReportedFinishesForTest()
    const base = makeRooms({ replies: () => 0, rows: () => [] })
    let workKey = ''
    let polls = 0
    const client: HostRoomClient = {
      ...base.client,
      progress: async (roomId) => {
        polls += 1
        if (polls === 1) submitGroupTaskDelivery({ workKey, step: '初判', content: '能' })
        if (polls === 2) submitGroupTaskDelivery({ workKey, step: '正文', content: '第一版正文' })
        if (polls === 3) submitGroupTaskDelivery({ workKey, step: '终审', content: '不发：今天不跟' })
        return await base.client.progress(roomId)
      }
    }
    const time = clock()
    const revisions: GroupTaskRecordRevision[] = []
    const result = await runGroupTask({
      workflow: redoWorkflow(),
      ledger: redoLedgerOf({ settledGivesRedo: true }),
      deps: {
        rooms: client, onWorkKey: (key) => { workKey = key },
        record: (_run, revision) => { revisions.push(revision) },
        now: time.now, sleep: time.sleep, pollMs: 100
      }
    })
    expect(result.ok).toBe(true)
    expect(revisions.filter((revision) => revision.status === 'failed')).toHaveLength(0)
  })

  it.each([
    [8, 6, ['初判', '素材单', '三候选', '选观点', '开工卡', '逻辑大纲', '正文', '终审']],
    [9, 7, ['初判', '素材单', '三候选', '选观点', '开工卡', '逻辑大纲', '正文', '标题', '终审']]
  ] as const)('旧 %i 棒形状兼容：终审不过退回目标步 %i、重交后复审过', async (stepCount, targetIndex, names) => {
    forgetReportedFinishesForTest()
    const base = makeRooms({ replies: () => 0, rows: () => [] })
    const steps: GroupTaskWorkflow = {
      ...workflow,
      each: undefined,
      steps: names.map((name) => ({ actor: lead, deliverable: `${name}：交付`, minChars: 1 }))
    }
    const finalIndex = stepCount - 1
    const friendlyWorkflow = steps
    const review = (run: GroupTaskRun): string => run.steps.find((step) => step.index === finalIndex)?.data ?? ''
    const count = (run: GroupTaskRun): number => (run.redoSteps ?? []).filter((index) => index === targetIndex).length
    const longLedger: GroupTaskLedger = {
      ...ledger,
      redoPending: (run) => review(run).includes('不过') && count(run) < 3 ? { stepIndex: targetIndex, stepName: names[targetIndex], reason: '审稿打回' } : undefined,
      settled: (run) => {
        if (review(run).includes('不过')) return count(run) < 3 ? { settled: false, redo: targetIndex, reason: '审稿打回' } : { settled: false, reason: '3 轮仍不过' }
        if (review(run).includes('过')) return { settled: true }
        return { settled: false, reason: '还没交齐' }
      }
    }
    let workKey = ''
    let polls = 0
    const client: HostRoomClient = {
      ...base.client,
      progress: async (roomId) => {
        polls += 1
        if (polls <= stepCount - 1) submitGroupTaskDelivery({ workKey, step: names[polls - 1]!, content: `初交-${String(polls)}` })
        else if (polls === stepCount) submitGroupTaskDelivery({ workKey, step: names[finalIndex]!, content: '不过：改正文' })
        else if (polls === stepCount + 1) submitGroupTaskDelivery({ workKey, step: names[targetIndex]!, content: `改好的${names[targetIndex]}` })
        else if (polls === stepCount + 2) submitGroupTaskDelivery({ workKey, step: names[finalIndex]!, content: '过' })
        return await base.client.progress(roomId)
      }
    }
    const time = clock()
    const result = await runGroupTask({
      workflow: friendlyWorkflow,
      ledger: longLedger,
      deps: { rooms: client, onWorkKey: (key) => { workKey = key }, now: time.now, sleep: time.sleep, pollMs: 100 }
    })
    expect(result.ok).toBe(true)
    expect(result.steps).toHaveLength(stepCount)
    expect(result.steps.at(-2)?.data).toBe(`改好的${names[targetIndex]}`)
    expect(result.steps.at(-1)?.data).toBe('过')
  })
})

describe('收口前先落位未处理的显式交付（同轮终审提交 → 立即上报）', () => {
  const raceWorkflow = (): GroupTaskWorkflow => ({
    ...workflow,
    each: undefined,
    steps: [
      { actor: lead, deliverable: '初判：能不能发', minChars: 1 },
      { actor: second, deliverable: '正文：整篇', minChars: 1 },
      { actor: lead, deliverable: '终审：过不过', minChars: 1 }
    ]
  })
  const raceLedger = (): GroupTaskLedger => {
    const reviewOf = (run: GroupTaskRun): string => run.steps.find((step) => step.name === '终审')?.data ?? ''
    return {
      ...ledger,
      finalOf: (run) => reviewOf(run).includes('过')
        ? { status: 'succeeded' as const, summary: '完成' }
        : { status: 'failed' as const, summary: '上报成功但没有成稿（缺终审）' },
      settled: (run) => reviewOf(run).includes('过') ? { settled: true } : { settled: false, reason: '还没交齐' },
      finish: (run) => reportedFinishOf(run.workKey)?.status === 'succeeded'
        ? { status: 'succeeded' as const, detail: '做完了' }
        : undefined
    }
  }

  it('内层 reportedFinish：终审提交后、下一次 poll 前成功上报，收口快照含终审且业务成稿可读', async () => {
    forgetReportedFinishesForTest(); forgetGroupTaskSubmissionsForTest()
    const base = makeRooms({ replies: () => 0, rows: () => [] })
    const reportTool = createReportFinishedTool({})
    let reportResult: Awaited<ReturnType<typeof reportTool.call>> | undefined
    let workKey = ''
    let polls = 0
    const client: HostRoomClient = {
      ...base.client,
      progress: async (roomId) => {
        polls += 1
        if (polls === 1) submitGroupTaskDelivery({ workKey, step: '初判', content: '能' })
        if (polls === 2) submitGroupTaskDelivery({ workKey, step: '正文', content: '完整正文' })
        return await base.client.progress(roomId)
      }
    }
    const time = clock()
    let sleepCalls = 0
    const sleep = async (ms: number) => {
      sleepCalls += 1
      if (sleepCalls === 4) {
        expect(submitGroupTaskDelivery({ workKey, step: '终审', content: '过' }).ok).toBe(true)
        reportResult = await reportTool.call({ status: 'succeeded', detail: '做完了', order: workKey })
      }
      await time.sleep(ms)
    }
    const result = await runGroupTask({
      workflow: raceWorkflow(),
      ledger: raceLedger(),
      deps: { rooms: client, onWorkKey: (key) => { workKey = key }, now: time.now, sleep, pollMs: 100 }
    })
    expect(reportResult?.isError).not.toBe(true)
    expect(result.ok).toBe(true)
    expect(result.steps.map((step) => step.name)).toEqual(['初判', '正文', '终审'])
    expect(result.steps.at(-1)?.data).toBe('过')
  })

  it('外层 businessFinish：等待轮里到达的终审提交与成功上报不被收口丢掉', async () => {
    forgetReportedFinishesForTest(); forgetGroupTaskSubmissionsForTest()
    const base = makeRooms({ replies: () => 0, rows: () => [] })
    let workKey = ''
    let polls = 0
    let injected = false
    const client: HostRoomClient = {
      ...base.client,
      progress: async (roomId) => {
        polls += 1
        if (polls === 1) submitGroupTaskDelivery({ workKey, step: '初判', content: '能' })
        if (polls === 2) submitGroupTaskDelivery({ workKey, step: '正文', content: '完整正文' })
        return await base.client.progress(roomId)
      }
    }
    const time = clock()
    const result = await runGroupTask({
      workflow: raceWorkflow(),
      ledger: raceLedger(),
      deps: {
        rooms: client,
        onWorkKey: (key) => { workKey = key },
        log: (event) => {
          if (event !== 'group-task-waiting' || injected) return
          injected = true
          expect(submitGroupTaskDelivery({ workKey, step: '终审', content: '过' }).ok).toBe(true)
          expect(reportGroupTaskFinished(workKey, { status: 'succeeded', detail: '做完了' })).toBe(true)
        },
        now: time.now, sleep: time.sleep, pollMs: 100
      }
    })
    expect(injected).toBe(true)
    expect(result.ok).toBe(true)
    expect(result.steps.map((step) => step.name)).toEqual(['初判', '正文', '终审'])
  })
})
