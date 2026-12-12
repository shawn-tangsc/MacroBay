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
    progress: async (): Promise<HostRoomResult<readonly { callId: string; replies: readonly unknown[]; speaking: readonly string[] }[]>> => {
      polls += 1
      const ready = options.repliesAfter !== undefined && polls >= options.repliesAfter
      return { ok: true, value: [{ callId: 'c1', replies: ready ? [{ text: '编号 1' }] : [], speaking: [] }] }
    }
  }
  return { client, posts, pollCount: () => polls }
}

describe('测试群能力：自测链', () => {
  it('串行点名：第一个人开口后才 @ 第二个人', async () => {
    const { client, posts } = makeClient({ repliesAfter: 1 })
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
    // 第一条只 @ 白鳞，第二条才 @ 青鳞——顺序即「一次只点一个人」。
    expect(posts).toEqual(['@白鳞 · 选题 请回复：编号 1', '@青鳞 · 快讯 请回复：编号 2'])
  })

  it('没人开口：超时收口，写清卡在谁', async () => {
    const { client, posts } = makeClient({ repliesAfter: 99 })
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
