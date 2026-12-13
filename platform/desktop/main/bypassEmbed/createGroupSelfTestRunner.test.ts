import { afterEach, describe, expect, it } from 'vitest'

import { createGroupSelfTestRunner } from './createGroupSelfTestRunner'
import { forgetHostRoomIdResolverForTest, resolveHostRoomIdByName } from './bypassEmbedHostRoomAccess'
import { forgetSelfTestMemberSelectorForTest, setSelfTestMemberSelector } from './bypassEmbedSelfTestMemberPolicy'

/**
 * 两处“注册位”的接线守卫（2026-12-13）：
 * 1. 自测成员选择位没注册 → 按钮回「挑不到」的原话，不退回任意两只；
 * 2. 宿主客户端建出来时**顺手注册按群名解析 roomId**（阶段 1 发帖链路登记要用）——
 *    这里断言它真的能从 state.rooms 里解析出 id，未注册时回 undefined（不拿群名当 id）。
 */
const hostFetch = (
  rooms: ReadonlyArray<{ id: string; name: string }>,
  bots: ReadonlyArray<{ id: string; name: string }> = []
) => (async (input: string | URL | Request, init?: RequestInit) => {
  void input
  if (init?.method !== 'POST') return new Response('', { status: 200, headers: { 'set-cookie': 'sid=abc; Path=/' } })
  return new Response(JSON.stringify({ ok: true, value: { bots, rooms } }), {
    status: 200,
    headers: { 'content-type': 'application/json', 'set-cookie': 'sid=abc; Path=/' }
  })
}) as unknown as typeof fetch

afterEach(() => {
  forgetHostRoomIdResolverForTest()
  forgetSelfTestMemberSelectorForTest()
})

describe('自测 runner 的两个注册位', () => {
  it('成员选择位没注册 → 不建群，原话是「选择位未注册」', async () => {
    const runner = createGroupSelfTestRunner({
      ensureRunning: async () => ({ state: 'ready', url: 'http://127.0.0.1:9000/' }),
      fetchImpl: hostFetch([])
    })
    const result = await runner()
    expect(result.ok).toBe(false)
    expect(result.detail).toContain('成员选择位未注册')
    expect(result.roomName).toBe('')
  })

  it('建 runner 时顺手注册「按群名解析 roomId」，未注册时回 undefined', async () => {
    expect(await resolveHostRoomIdByName('测试群')).toBeUndefined()
    createGroupSelfTestRunner({
      ensureRunning: async () => ({ state: 'ready', url: 'http://127.0.0.1:9000/' }),
      fetchImpl: hostFetch([{ id: 'room-1', name: '测试群' }])
    })
    expect(await resolveHostRoomIdByName('测试群')).toBe('room-1')
    expect(await resolveHostRoomIdByName('不存在的群')).toBeUndefined()
  })

  it('没有可点的成员时，成员选择位给的实话原样传给按钮', async () => {
    setSelfTestMemberSelector(() => [])
    const runner = createGroupSelfTestRunner({
      ensureRunning: async () => ({ state: 'ready', url: 'http://127.0.0.1:9000/' }),
      fetchImpl: hostFetch([], [{ id: 'b1', name: '午马 · 复盘台' }, { id: 'b2', name: '亥猪 · 交易厅' }])
    })
    const result = await runner()
    expect(result.ok).toBe(false)
    expect(result.detail).toContain('没有空闲的已启用角色')
  })
})
