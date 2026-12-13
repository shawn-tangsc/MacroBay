import { describe, expect, it } from 'vitest'

import type { HostRoomClient, HostRoomResult } from './bypassEmbedHostRooms'
import { runGroupSelfTest } from './bypassEmbedGroupSelfTest'

/**
 * 自测链的守卫（2026-12-12）：
 * 1. 串行：必须等第一个人开口，才 @ 第二个人（同一时刻只有一个被点名）；
 * 2. 必出结果：对方不开口时按超时收口，并写清卡在谁、卡在第几步；
 * 3. 失败不当成功；建群失败直接停，不去点名。
 */
const members = [{ id: 'bot-a', name: '白鳞 · 选题' }, { id: 'bot-b', name: '青鳞 · 快讯' }]

const makeClient = (options: { repliesAfter?: number; failCreate?: boolean } = {}) => {
  const posts: string[] = []
  let polls = 0
  const client: HostRoomClient = {
    createRoom: async () => options.failCreate === true
      ? { ok: false, reason: 'create-room-refused: bot/invalid' }
      : { ok: true, value: { roomId: 'room-1', name: '测试' } },
    postMessage: async ({ text }) => { posts.push(text); return { ok: true, value: null } },
    updateRoom: async () => ({ ok: true, value: { roomId: 'room-1', name: '测试', notice: '' } }),
    roomIdByName: async () => ({ ok: true, value: null }),
    readState: async () => ({ ok: true, value: { bots: [] } }),
    progress: async (): Promise<HostRoomResult<readonly { callId: string; replies: readonly unknown[]; speaking: readonly string[] }[]>> => {
      polls += 1
      // 模拟成员推进：第 N 次轮询时群里已经有 N 条发言（第一个人回了、随后第二个人回了）。
      const count = options.repliesAfter === undefined ? 0 : Math.min(polls, options.repliesAfter)
      const replies = Array.from({ length: count }, (_, index) => ({ text: `第 ${index + 1} 条` }))
      return { ok: true, value: [{ callId: 'c1', replies, speaking: [] }] }
    }
  }
  return { client, posts, pollCount: () => polls }
}

describe('测试群能力：自测链', () => {
  it('平台只点第一个人：第二个人由第一个人自己转交（等它俩都开口就算通过）', async () => {
    const { client, posts } = makeClient({ repliesAfter: 2 })
    let now = 0
    const result = await runGroupSelfTest({
      client,
      members: async () => members,
      now: () => now,
      sleep: async (ms) => { now += ms },
      timeoutMs: 10_000,
      pollMs: 100
    })
    expect(result.ok).toBe(true)
    expect(result.step).toBe('done')
    // 平台只发一条、只点第一个人；转交给成员自己做（用户 2026-12-12 更正的工作流形状）。
    expect(posts).toHaveLength(1)
    expect(posts[0]).toContain('@白鳞 · 选题')
    expect(posts[0]).toContain('@青鳞 · 快讯')
  })

  it('没人开口：超时收口，写清卡在谁', async () => {
    const { client, posts } = makeClient({ repliesAfter: 0 })
    let now = 0
    const result = await runGroupSelfTest({
      client,
      members: async () => members,
      now: () => now,
      sleep: async (ms) => { now += ms },
      timeoutMs: 3_000,
      pollMs: 500
    })
    expect(result.ok).toBe(false)
    expect(result.step).toBe('call-first')
    expect(result.detail).toContain('白鳞 · 选题')
    expect(result.detail).toContain('没开口')
    expect(posts).toHaveLength(1)
  })

  it('建群失败：直接停，不点名', async () => {
    const { client, posts } = makeClient({ failCreate: true })
    const result = await runGroupSelfTest({ client, members: async () => members, now: () => 0, sleep: async () => undefined })
    expect(result.ok).toBe(false)
    expect(result.step).toBe('create-room')
    expect(result.detail).toContain('create-room-refused')
    expect(posts).toHaveLength(0)
  })

  it('成员不足两只：报清楚，不去建群', async () => {
    const { client } = makeClient()
    const result = await runGroupSelfTest({ client, members: async () => members.slice(0, 1), now: () => 0, sleep: async () => undefined })
    expect(result.ok).toBe(false)
    expect(result.detail).toContain('不足两只')
  })
})

  it('第一个人回了但没转交：报「卡在交接」，不报通过', async () => {
    const { client } = makeClient({ repliesAfter: 1 })
    let now = 0
    const result = await runGroupSelfTest({
      client,
      members: async () => members,
      now: () => now,
      sleep: async (ms) => { now += ms },
      timeoutMs: 3_000,
      pollMs: 500
    })
    expect(result.ok).toBe(false)
    expect(result.step).toBe('call-second')
    expect(result.detail).toContain('没把活交给')
  })

describe('测试群能力：每步的时刻与用时', () => {
  it('两条发言各自带时刻与间隔，不共用同一个时刻、不写 0', async () => {
    const { client } = makeClient({ repliesAfter: 2 })
    let now = 0
    const result = await runGroupSelfTest({
      client,
      members: async () => members,
      now: () => now,
      sleep: async (ms) => { now += ms },
      timeoutMs: 10_000,
      pollMs: 100
    })
    expect(result.steps).toHaveLength(2)
    expect(result.steps[0]!.at).toBe(100)
    expect(result.steps[0]!.ms).toBe(100)
    expect(result.steps[1]!.at).toBe(200)
    expect(result.steps[1]!.ms).toBe(100)
  })
})

describe('测试群能力：成员挑不到', () => {
  it('把产品侧那句实话原样交出去，不改写成「不足两只」', async () => {
    const { client, posts } = makeClient()
    const result = await runGroupSelfTest({
      client,
      members: async () => ({ error: '没有空闲的已启用角色（现在合格 0 只），不建群' }),
      now: () => 0,
      sleep: async () => undefined
    })
    expect(result.ok).toBe(false)
    expect(result.detail).toBe('没有空闲的已启用角色（现在合格 0 只），不建群')
    expect(posts).toHaveLength(0)
  })
})
