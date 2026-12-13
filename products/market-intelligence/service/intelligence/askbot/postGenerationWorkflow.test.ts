import { DatabaseSync } from 'node:sqlite'

import { afterEach, describe, expect, it } from 'vitest'

import { forgetGroupTaskRoomsForTest, setGroupTaskRooms } from '@platform/desktop/main/bypassEmbed/bypassEmbedGroupTaskRooms'
import type { HostRoomClient } from '@platform/desktop/main/bypassEmbed/bypassEmbedHostRooms'

import { workLogPolicy } from '../../../contracts/workLog'
import { createWorkLogStore } from '../store/workLogStore'
import { createPostGenerationRunner } from './postGenerationWorkflow'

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

const fakeRooms = (repliesAtPoll: number) => {
  let polls = 0
  const posts: string[] = []
  const created: string[] = []
  const notices: string[] = []
  const client: HostRoomClient = {
    createRoom: async (input) => { created.push(input.name); return { ok: true, value: { roomId: 'room-1', name: input.name } } },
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
      const who = ['白鳞 · 选题', '青鳞 · 快讯', '巳蛇 · 新闻编辑部']
      const replies = ['选题判断：值得写（题材硬）', '快讯稿正文：BTC 算力创新高…', '审稿结论：发（三点齐）']
        .slice(0, count)
        .map((text, index) => ({ who: who[index]!, text }))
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
    expect(rooms.notices[0]).toContain('白鳞 · 选题：交 选题判断')
    expect(rooms.notices[0]).toContain('巳蛇 · 新闻编辑部：交 审稿结论')
    // 平台只发一条开场，只点第一个人。
    expect(rooms.posts).toHaveLength(1)
    expect(rooms.posts[0]).toContain('@白鳞 · 选题')

    const rows = db.prepare(`select * from ${workLogPolicy.table} order by seq`).all() as Record<string, unknown>[]
    // 一条主记录逐版演进：进行中 → 群已建好已点名 → 终态（中间节点 2026-12-13 用户要求实时可见）。
    expect(rows).toHaveLength(3)
    expect(rows.every((row) => row.actor_key === 'zodiac-snake')).toBe(true)
    expect(rows.map((row) => row.status)).toEqual(['running', 'running', 'succeeded'])

    const final = rows[2]!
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
    expect(sent[0]!.namespace).toBe('test')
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
