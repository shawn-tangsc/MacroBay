import { DatabaseSync } from 'node:sqlite'

import { afterEach, describe, expect, it } from 'vitest'

import { forgetGroupTaskRoomsForTest, setGroupTaskRooms } from '@platform/desktop/main/bypassEmbed/bypassEmbedGroupTaskRooms'
import type { HostRoomClient } from '@platform/desktop/main/bypassEmbed/bypassEmbedHostRooms'

import { workLogPolicy } from '../../../contracts/workLog'
import { createWorkLogStore } from '../store/workLogStore'
import { createPostGenerationRunner, reviewVerdictOf } from './postGenerationWorkflow'

/**
 * 「生成帖子」新线的守卫（2026-12-13）：
 * 1. 素材来自注入的新闻（标题原样进群名与对象），不从天上掉；
 * 2. 三棒按 白鳞 → 青鳞 → 巳蛇 的顺序点名，平台只发第一条开场；
 * 3. 记录挂巳蛇名下（zodiac-snake），payload 里带那条新闻的 itemId 与三棒原文；
 * 4. 运行时没注册房间客户端时不假装跑过。
 */
const material = {
  itemId: 'news-1',
  title: 'BTC 算力创新高',
  body: '正'.repeat(500),
  publishedAt: '2026-12-13T01:00:00.000Z',
  url: 'https://example.com/news-1'
}

const fakeRooms = (repliesAtPoll: number, texts?: readonly [string, string, string], extra?: Readonly<{ createReason?: string }>) => {
  let polls = 0
  const posts: string[] = []
  const created: string[] = []
  const notices: string[] = []
  const client: HostRoomClient = {
    createRoom: async (input) => {
      created.push(input.name)
      // 建群被拒（2026-12-13 真机：同名群）——宿主原话原样带回来。
      return extra?.createReason === undefined
        ? { ok: true, value: { roomId: 'room-1', name: input.name } }
        : { ok: false, reason: extra.createReason }
    },
    updateRoom: async (input) => { notices.push(input.notice ?? ''); return { ok: true, value: { roomId: input.roomId, name: 'x', notice: input.notice ?? '' } } },
    postMessage: async ({ text }) => { posts.push(text); return { ok: true, value: null } },
    roomIdByName: async () => ({ ok: true, value: null }),
    readState: async () => ({
      ok: true,
      value: {
        bots: [
          { id: 'bot-bailin', name: '白鳞 · 选题' },
          { id: 'bot-qinglin', name: '青鳞 · 快讯' },
          { id: 'bot-snake', name: '巳蛇 · 新闻编辑部' }
        ]
      }
    }),
    progress: async () => {
      polls += 1
      const count = polls >= repliesAtPoll ? 3 : 0
      // 真实行形状：机器人行按 botId + name 认人（宿主行没有 who）。
      const members = [
        { botId: 'bot-bailin', name: '白鳞 · 选题' },
        { botId: 'bot-qinglin', name: '青鳞 · 快讯' },
        { botId: 'bot-snake', name: '巳蛇 · 新闻编辑部' }
      ]
      // 「交稿」判据（业务口径）：选题 ≥20 字、稿子 ≥200 字。
      const replies = (texts ?? [
        '素材：某新闻\n要答的问题：对持币的人意味着什么\n受众：宏观交易者\n传导：CPI → 利率 → 美元\n关键读数：18,050 日元\n  112 美元\n观点：不改变仓位\n论证：没有可交易标的\n逻辑大纲：事实→传导→结论\n读者的钱怎么办：不加仓\n身份：持仓读者\n心情：观望\n版面：单屏',
        `快讯稿正文：${'稿'.repeat(220)}`,
        '结论：发\n理由：三点齐：来源、时间、读数都对得上\n改稿轮次：2\n\n标题：算力新高不是利好，是成本线在抬'
      ])
        .slice(0, count)
        .map((text, index) => ({ ...members[index]!, text }))
      return { ok: true, value: [{ callId: 'c1', replies, speaking: [] }] }
    }
  }
  return { client, posts, created, notices }
}

afterEach(() => { forgetGroupTaskRoomsForTest() })

function seededStore() {
  const db = new DatabaseSync(':memory:')
  return { db, store: createWorkLogStore(db) }
}

import { publishedReceiptOf } from './postGenerationWorkflow'

describe('生成帖子：新线走群任务运行时', () => {
  it('三棒接力：群名带新闻标题，记录挂巳蛇名下并带素材 id', async () => {
    const { db, store } = seededStore()
    const rooms = fakeRooms(1)
    setGroupTaskRooms(rooms.client)
    const runner = createPostGenerationRunner({ workLog: store, dataDir: '/tmp/never-read', material })

    const result = await runner()
    expect(result.ok).toBe(true)

    // 群名三段合规，第三段是标题（标题原样，不是占位）。
    expect(rooms.created).toHaveLength(1)
    expect(rooms.created[0]).toMatch(/^巳蛇 · 生成帖子 · BTC 算力创新高/)
    // 公告写了三棒谁交什么。
    expect(rooms.notices[0]).toContain('白鳞 · 选题：交 选题判断：素材 / 要答的问题')
    expect(rooms.notices[0]).toContain('巳蛇 · 新闻编辑部：交 审稿：发 / 不发 + 理由 + 改稿轮次')
    // 2026-12-13：标题不在正文那一棒写，由审稿那一棒单独起。
    expect(rooms.notices[0]).toContain('不含标题')
    expect(rooms.notices[0]).toContain('标题：<一句>')
    // 平台只发一条开场，只点第一个人。
    expect(rooms.posts).toHaveLength(1)
    expect(rooms.posts[0]).toContain('@白鳞 · 选题')

    const rows = db.prepare(`select * from ${workLogPolicy.table} order by seq`).all() as Record<string, unknown>[]
    // 一条主记录逐版演进：进行中 → 群已建好已点名 → 终态 → 送达状态（成功也要写）。
    expect(rows).toHaveLength(4)
    expect(rows.every((row) => row.actor_key === 'zodiac-snake')).toBe(true)
    expect(rows.map((row) => row.status)).toEqual(['running', 'running', 'succeeded', 'succeeded'])

    const final = rows[3]!
    const payload = JSON.parse(String(final.payload_json)) as Record<string, unknown>
    expect(payload.kind).toBe('post-generation')
    expect((payload.news as Record<string, unknown>).itemId).toBe('news-1')
    expect((payload.news as Record<string, unknown>).title).toBe('BTC 算力创新高')
    expect((payload.steps as Array<Record<string, unknown>>).map((step) => step.actor)).toEqual([
      '白鳞 · 选题', '青鳞 · 快讯', '巳蛇 · 新闻编辑部'
    ])
    expect(String(final.title_params_json)).toContain('关于〈BTC 算力创新高〉的帖子')
    // 记录里能回查群 id（阶段 1 口径）。
    expect(JSON.parse(String(final.detail_ref_json))).toMatchObject({ roomId: 'room-1', newsItemId: 'news-1' })
    // 按项收：开工前 12 项、产物三项、成员与交接都有值（不是从原文猜的）。
    const parsed = JSON.parse(String(final.payload_json)) as Record<string, unknown>
    expect(Object.keys(parsed.prep as Record<string, string>)).toHaveLength(12)
    expect((parsed.prep as Record<string, string>)['关键读数']).toContain('112 美元')
    expect(parsed.review).toMatchObject({ verdict: '发', rounds: '2' })
    expect(parsed.members).toHaveLength(3)
    expect(String(parsed.handover)).toContain('→')
    // 标题是独立字段：从审稿那一棒取，不从正文第一行切。
    expect((parsed.post as Record<string, string>).title).toBe('算力新高不是利好，是成本线在抬')
    // 推送成功（用例没注入 submitNotification → no-channel）：送达状态必须有值，不许空。
    expect((JSON.parse(String(final.payload_json)) as Record<string, unknown>).delivery).toMatchObject({ state: 'none', reason: 'no-channel' })
  })

  it('房间客户端没注册：如实回「未接线」，不建群、不写记录', async () => {
    const { db, store } = seededStore()
    const runner = createPostGenerationRunner({ workLog: store, dataDir: '/tmp/never-read', material })
    const result = await runner()
    expect(result.ok).toBe(false)
    expect(result.detail).toContain('未接线')
    expect((db.prepare(`select count(*) as n from ${workLogPolicy.table}`).get() as Record<string, unknown>).n).toBe(0)
  })

  it('新闻库里没有可用原文：如实回，不编素材', async () => {
    const { store } = seededStore()
    setGroupTaskRooms(fakeRooms(1).client)
    // dataDir 指向不存在的库 → 读口回 undefined。
    const runner = createPostGenerationRunner({ workLog: store, dataDir: '/tmp/definitely-no-news-db' })
    const result = await runner()
    expect(result.ok).toBe(false)
    expect(result.detail).toContain('没有可用的原文')
  })
})

describe('发布回执改判（2026-12-13 真机：记录说失败，稿其实 21:34 已发出）', () => {
  it('群里报了 PUBLISHED:ok / status=sent 就认，别拿「每人说过一次」当判据', () => {
    const steps = [
      { at: '2026-12-13T13:30:00.000Z', actor: '白鳞 · 选题', data: '选题判断：值得写，理由是……' },
      { at: '2026-12-13T13:33:00.000Z', actor: '青鳞 · 快讯', data: '【正文】……' },
      { at: '2026-12-13T13:34:00.000Z', actor: '巳蛇 · 新闻编辑部', data: '已发出：21:34，status=sent。正文逐字用的就是你这一版。' }
    ]
    const receipt = publishedReceiptOf(steps)
    expect(receipt).toBeDefined()
    expect(receipt!.line).toContain('status=sent')
    // 没有回执的那几行不算发出去。
    expect(publishedReceiptOf([{ at: '2026-12-13T13:30:00.000Z', actor: '白鳞 · 选题', data: '选题判断：值得写' }])).toBeUndefined()
  })
})

describe('结算判据：审稿结论怎么算结算（2026-12-13 真机：打回不算做完）', () => {
  it('发/不发/不继续 = 结算；打回/改 = 没结算；没写结论 = 没结算（不猜）', () => {
    expect(reviewVerdictOf('结论：发\n理由：三点齐').final).toBe(true)
    expect(reviewVerdictOf('结论：不发\n理由：不可发').final).toBe(true)
    expect(reviewVerdictOf('结论：不继续').final).toBe(true)
    const revision = reviewVerdictOf('结论：不过：改三处')
    expect(revision.final).toBe(false)
    expect(revision.reason).toContain('打回')
    expect(reviewVerdictOf('我看还行，等稿').final).toBe(false)
  })
})

describe('生成帖子：推手机', () => {
  it('跑完推一条（测试命名空间）；任务结果不受推送影响', async () => {
    const { store } = seededStore()
    setGroupTaskRooms(fakeRooms(1).client)
    const sent: Array<Record<string, unknown>> = []
    const runner = createPostGenerationRunner({
      workLog: store,
      dataDir: '/tmp/never-read',
      material,
      submitNotification: async (request) => { sent.push(request as unknown as Record<string, unknown>) }
    })
    const result = await runner()
    expect(result.ok).toBe(true)
    expect(sent).toHaveLength(1)
    // 2026-12-13 用户「还【测试】这个是标准流程了」：不再是测试链路，不再用 test 命名空间。
    expect(sent[0]!.namespace).toBeUndefined()
    expect(sent[0]!.eventTypeId).toBe('market-intelligence.post-generation.result')
  })

  it('推送失败只记日志 + 记录写「未送达」，不算任务失败', async () => {
    const { db, store } = seededStore()
    setGroupTaskRooms(fakeRooms(1).client)
    const logs: Array<{ event: string }> = []
    const runner = createPostGenerationRunner({
      workLog: store,
      dataDir: '/tmp/never-read',
      material,
      log: (level, event) => { void level; logs.push({ event }) },
      submitNotification: async () => { throw new Error('channel-down') }
    })
    const result = await runner()
    expect(result.ok).toBe(true)
    expect(logs.map((entry) => entry.event)).toContain('post-generation-push-failed')
    const rows = db.prepare(`select * from ${workLogPolicy.table} order by seq`).all() as Record<string, unknown>[]
    const last = JSON.parse(String(rows.at(-1)!.payload_json)) as Record<string, unknown>
    expect(last.channel).toBe('未送达')
  })
})

describe('生成帖子：终态判据归业务（2026-12-13 真机教训）', () => {
  it('第二棒只给过程话、没有稿：终态 failed、detail 写「卡在 青鳞（第 2 棒）」、手机推卡点不推那段话', async () => {
    const { db, store } = seededStore()
    const processTalk = '稿子还没到我手上。这一棒我只定标准：素材是厂商自述，没有损失数字，也没有可指时间窗的资产读数。'
    setGroupTaskRooms(fakeRooms(1, [
      '选题判断：值得写。素材有可引原文与时间，能写成一帖。',
      processTalk,
      // 审稿给了终态结论（不发），所以这一单能结算；结算后业务判据发现「第 2 棒没交稿」→ 失败推卡点。
      '结论：不发\n理由：稿子没交，没法审'
    ]).client)
    const sent: Array<Record<string, unknown>> = []
    const runner = createPostGenerationRunner({
      workLog: store,
      dataDir: '/tmp/never-read',
      material,
      // 内容不够时运行时不再立刻收口（2026-12-13）：用注入的短预算，不跑 180 秒真时间。
      deadlineMs: 300,
      pollMs: 20,
      submitNotification: async (request) => { sent.push(request as unknown as Record<string, unknown>) }
    })
    const result = await runner()
    expect(result.ok).toBe(false)
    expect(result.detail).toContain('青鳞')
    expect(result.detail).toContain('第 2 棒')

    const rows = db.prepare(`select * from ${workLogPolicy.table} order by seq`).all() as Record<string, unknown>[]
    expect(rows.at(-1)!.status).toBe('failed')
    expect(sent).toHaveLength(1)
    const body = String((sent[0]!.bodyParams as Record<string, unknown>).body)
    expect(body).toContain('卡在 青鳞 · 快讯（第 2 棒：没交稿）')
    expect(body).not.toContain('我只定标准')
  })
})

describe('建群这一环（2026-12-13 真机 22:05：同名群被拒 → 0 秒失败还嫁祸给白鳞）', () => {
  it('① 同一标题连跑两次都能建出群：群名第三段带本次时刻', async () => {
    const names: string[] = []
    const { client } = fakeRooms(1)
    const recording = {
      ...client,
      createRoom: async (input: Parameters<typeof client.createRoom>[0]) => {
        names.push(input.name)
        return { ok: true as const, value: { roomId: `room-${String(names.length)}`, name: input.name } }
      }
    }
    setGroupTaskRooms(recording)
    const { store } = seededStore()
    const first = await createPostGenerationRunner({ workLog: store, dataDir: '/tmp/never-read', material })()
    setGroupTaskRooms(recording)
    const second = await createPostGenerationRunner({ workLog: store, dataDir: '/tmp/never-read', material })()
    expect(first.ok).toBe(true)
    expect(second.ok).toBe(true)
    expect(names).toHaveLength(2)
    // 时刻由运行时统一补（用户 2026-12-13）：三段格式不变，第三段末尾一个时刻，业务侧不再自己拼。
    expect(names[0]).toMatch(/^巳蛇 · 生成帖子 · .+ [0-9]{2}:[0-9]{2}:[0-9]{2}$/u)
    // 只出现一个时刻（业务拼一次 + 运行时再拼一次就会出现两个）。
    expect(names[0]!.match(/[0-9]{2}:[0-9]{2}:[0-9]{2}/gu)).toHaveLength(1)
  })

  it('② 建群被拒：detail 说真话（建群失败 + 宿主原话），不许改写成「卡在第 1 棒」', async () => {
    const { db, store } = seededStore()
    const host = 'create-room-refused: bot/refused · Another group chat is already called "巳蛇 · 生成帖子 · 某帖"'
    setGroupTaskRooms(fakeRooms(1, undefined, { createReason: host }).client)
    const sent: Array<Record<string, unknown>> = []
    const runner = createPostGenerationRunner({
      workLog: store, dataDir: '/tmp/never-read', material,
      submitNotification: async (request) => { sent.push(request as unknown as Record<string, unknown>) }
    })
    const result = await runner()
    expect(result.ok).toBe(false)
    expect(result.detail).toContain('建群失败')
    expect(result.detail).toContain('Another group chat is already called')
    expect(result.detail).not.toContain('第 1 棒')
    expect(result.detail).not.toContain('没交选题判断')

    // ③ 只写一版（不再补一条送达版本），推送正文是真实原因。
    const rows = db.prepare(`select * from ${workLogPolicy.table} order by seq`).all() as Record<string, unknown>[]
    expect(rows).toHaveLength(1)
    expect(rows[0]!.status).toBe('failed')
    expect(sent).toHaveLength(1)
    const body = String((sent[0]!.bodyParams as Record<string, unknown>).body)
    expect(body).toContain('建群失败')
    expect(body).toContain('Another group chat is already called')
    expect(body).not.toContain('第 1 棒')
    expect(body).not.toContain('create-room-refused')
  })
})
