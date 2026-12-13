import { describe, expect, it } from 'vitest'

import {
  groupTaskNameIssueOf,
  runGroupTask,
  type GroupTaskLedger,
  type GroupTaskRecordRevision,
  type GroupTaskRun,
  type GroupTaskWorkflow
} from './bypassEmbedGroupTaskRuntime'
import type { HostRoomClient } from './bypassEmbedHostRooms'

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
  deadlineMs: 300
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
}>) => {
  let polls = 0
  const posts: string[] = []
  const created: string[][] = []
  const notices: string[] = []
  const client: HostRoomClient = {
    createRoom: async (input) => {
      created.push([...input.members])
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
    readState: async () => ({ ok: true, value: { bots: [] } }),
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
  return { client, posts, notices, created, pollCount: () => polls }
}

const clock = () => {
  let now = 0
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

  it('没人开口：平台再点一次 + 兜底催两轮，然后收口报「卡在点名」', async () => {
    const { client, posts } = makeRooms({ replies: () => 0 })
    const { result, revisions } = await run(client)

    expect(result.ok).toBe(false)
    expect(result.nudges).toBe(3)
    expect(result.detail).toContain('卡在点名')
    expect(result.detail).toContain(lead.name)
    expect(result.stuckAt).toEqual({ who: lead.name, step: '第 1 棒' })
    // 开场 1 条 + 催 3 条；催的对象始终是「该干活的那个人」。
    expect(posts).toHaveLength(4)
    expect(posts.slice(1).every((text) => text.includes(`@${lead.name}`))).toBe(true)
    expect(revisions.map((revision) => revision.status)).toEqual(['running', 'running', 'failed'])
    // 运行时不再推：接口上没有 push / notify（推送归业务）。
  })

  it('第一个人回了没交给第二个人：报「卡在交接」，不报通过', async () => {
    const { client } = makeRooms({ replies: (poll) => (poll >= 1 ? 1 : 0) })
    const { result } = await run(client)

    expect(result.ok).toBe(false)
    expect(result.detail).toContain('卡在交接')
    expect(result.stuckAt).toEqual({ who: second.name, step: '第 2 棒' })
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

describe('群名规矩（用户 2026-12-13）', () => {
  it('两段名（缺对象）：不建群，直接回「群名不合规：缺对象」', async () => {
    const { client, posts } = makeRooms({ replies: () => 2 })
    let created = 0
    const spy: HostRoomClient = {
      ...client,
      createRoom: async (input) => { created += 1; return client.createRoom(input) }
    }
    const time = clock()
    const result = await runGroupTask({
      workflow: { ...workflow, name: '小道童 · 测试群能力' },
      ledger,
      deps: { rooms: spy, now: time.now, sleep: time.sleep, pollMs: 100 }
    })
    expect(result.ok).toBe(false)
    expect(result.detail).toContain('群名不合规：缺对象')
    expect(created).toBe(0)
    expect(posts).toHaveLength(0)
  })

  it('名字里带 requestKey：不建群，回「含内部标识」', async () => {
    const { client } = makeRooms({ replies: () => 2 })
    let created = 0
    const spy: HostRoomClient = {
      ...client,
      createRoom: async (input) => { created += 1; return client.createRoom(input) }
    }
    const time = clock()
    const result = await runGroupTask({
      workflow: { ...workflow, name: '巳蛇 · 发帖 · requestKey-8f3c' },
      ledger,
      deps: { rooms: spy, now: time.now, sleep: time.sleep, pollMs: 100 }
    })
    expect(result.ok).toBe(false)
    expect(result.detail).toContain('群名不合规：含内部标识')
    expect(created).toBe(0)
  })

  it('合规判据：三段齐、缺对象写「未指定对象」也算合规，slug 不算', () => {
    expect(groupTaskNameIssueOf('小道童 · 测试群能力 · 二人接龙').ok).toBe(true)
    expect(groupTaskNameIssueOf('卯兔 · 日报编制 · 未指定对象').ok).toBe(true)
    expect(groupTaskNameIssueOf('卯兔 · 日报编制').ok).toBe(false)
    expect(groupTaskNameIssueOf('liuyao-post-miner-selli · 发帖 · 新闻').ok).toBe(false)
  })
})

describe('收口按「不同发言人」算，不按发言条数（2026-12-13 真机回归）', () => {
  it('第一棒连发 3 条、第二棒没动：不收口、不推送，报「卡在交接」', async () => {
    // 同一个人连发三条——按条数会误判为「都问完了」，按发言人才知道第二棒没动。
    const { client } = makeRooms({ replies: () => 3, speaker: () => lead.id })
    const { result, revisions } = await run(client)
    expect(result.ok).toBe(false)
    expect(result.detail).toContain('卡在交接')
    expect(result.stuckAt?.who).toBe(second.name)
    expect(result.steps).toHaveLength(1)
    // 进行中 → 群已建好 → 第一棒已交 → 终态失败（同一行原地演进）。
    expect(revisions.map((revision) => revision.status)).toEqual(['running', 'running', 'running', 'failed'])
  })
})

describe('状态行不算发言（2026-12-13 真机：宿主每只后面都跟一条「开始做了」）', () => {
  it('整轮只有 kind 状态行、没有一句真话：不算任何人开口，收口报卡在点名', async () => {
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
    expect(result.detail).toContain('卡在点名')
    // 开场 1 条 + 催 3 条；状态行一次都没被当成发言。
    expect(posts).toHaveLength(4)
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
    expect(result.detail).toContain('还差 1 棒')
    expect(result.stuckAt?.who).toBe(second.name)
  })
})

describe('收口回读重建（2026-12-13：证据在群里，别只看现场抓到的那几条）', () => {
  const rowOf = (botId: string, name: string, text: string) => ({ botId, name, text, time: '2026-12-13T10:43:30.000Z' })

  it('① 轮询一行都没抓到，房间里有三条真消息 → 收口后 steps 仍三条、按成员表顺序', async () => {
    let polls = 0
    const rows = [
      rowOf('bot-a', lead.name, '第一棒交的东西。'),
      rowOf('bot-b', second.name, '第二棒交的东西。')
    ]
    const client: HostRoomClient = {
      createRoom: async (input) => ({ ok: true, value: { roomId: 'room-1', name: input.name } }),
      updateRoom: async (input) => ({ ok: true, value: { roomId: input.roomId, name: 'x', notice: input.notice ?? '' } }),
      postMessage: async () => ({ ok: true, value: null }),
      roomIdByName: async () => ({ ok: true, value: null }),
      readState: async () => ({ ok: true, value: { bots: [] } }),
      // 轮询期间永远空；回读那一次（收口时最后调用）才返回真行。
      progress: async () => {
        polls += 1
        return { ok: true, value: [{ callId: 'c1', replies: polls > 12 ? rows : [], speaking: [] }] }
      }
    }
    const { result } = await run(client)
    expect(result.ok).toBe(false) // 判定不因回读改变：轮询里没人说话
    expect(result.steps.map((step) => step.actor)).toEqual([lead.name, second.name])
    expect(result.detail).toContain('卡在点名')
  })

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
    expect(result.detail).toContain(third.name)
    expect(result.detail).toContain('第 3 棒')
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
      workflow,
      ledger,
      deps: { rooms: client, now: time.now, sleep: time.sleep, pollMs: 100, log: (event) => { logs.push({ event }) } }
    })
    expect(result.ok).toBe(false)
    expect(result.steps).toHaveLength(1)
    expect(logs.map((entry) => entry.event)).toContain('group-task-progress-replay-failed')
  })
})

describe('每人取最后一条真消息（2026-12-13 真机：三棒全是开场白）', () => {
  it('开场白之后才是交付物：steps 用后一条；只有一条时照旧用它', async () => {
    const { client } = makeRooms({
      replies: () => 0,
      rows: () => [
        { botId: 'bot-a', name: lead.name, text: '收到，我先判断这条值不值得写。', time: '2026-12-13T11:28:40.000Z' },
        { botId: 'bot-a', name: lead.name, text: '选题判断：值得写，依据有三条。', time: '2026-12-13T11:28:45.000Z' },
        { botId: 'bot-b', name: second.name, text: '稿子已交审稿，等它回来。', time: '2026-12-13T11:28:50.000Z' },
        { botId: 'bot-b', name: second.name, text: '【正文】\n标题\n\n正文第一段。', time: '2026-12-13T11:29:40.000Z' }
      ]
    })
    const { result } = await run(client)
    expect(result.ok).toBe(true)
    expect(result.steps.map((step) => step.data)).toEqual([
      '选题判断：值得写，依据有三条。',
      '【正文】\n标题\n\n正文第一段。'
    ])
    // 实时演进用的也是后一条（不是开场白）。
    expect(result.steps.every((step) => !step.data.startsWith('收到'))).toBe(true)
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
    const result = await runGroupTask({
      workflow,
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

  it('⑤ 已结算但有人正在写：先不收口，等 speaking 空了才写「已完成」', async () => {
    const accepted = (): readonly unknown[] => [
      { botId: 'bot-a', name: lead.name, text: '选题判断：值得写。', time: '2026-12-13T11:28:40.000Z' },
      { botId: 'bot-b', name: second.name, text: '结论：发\n理由：三点齐', time: '2026-12-13T11:30:00.000Z' }
    ]
    const { client } = makeRooms({ replies: () => 0, rows: accepted, speaking: (poll) => (poll < 3 ? [second.id] : []) })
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
