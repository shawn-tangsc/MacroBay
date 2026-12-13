import { afterEach, describe, expect, it } from 'vitest'

import { createGroupSelfTestRunner } from './createGroupSelfTestRunner'
import { forgetGroupTaskSinkForTest, setGroupTaskSink, type GroupTaskSinkEvent } from './bypassEmbedGroupTaskSink'
import { forgetGroupTaskRoomsForTest } from './bypassEmbedHostRoomBootstrap'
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
  forgetGroupTaskRoomsForTest()
  forgetHostRoomIdResolverForTest()
  forgetSelfTestMemberSelectorForTest()
  forgetGroupTaskSinkForTest()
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

describe('测试群能力：整条链走运行时', () => {
  it('只发一条开场；写 running 与终态两版；结束推一次', async () => {
    const served: Array<{ endpoint: string; payload: unknown }> = []
    const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
      void input
      if (init?.method !== 'POST') return new Response('', { status: 200, headers: { 'set-cookie': 'sid=abc; Path=/' } })
      const body = JSON.parse(String(init.body ?? '{}')) as { endpoint: string; payload: unknown }
      served.push(body)
      const value = body.endpoint === 'state'
        ? { bots: [{ id: 'b1', name: '子鼠 · 行情观察台' }, { id: 'b2', name: '丑牛 · 事件监听台' }], rooms: [] }
        : body.endpoint === 'create-room'
          ? { id: 'room-1', name: '测试 · 二人接龙 · 12:00' }
          : body.endpoint === 'update-room'
            ? { room: { id: 'room-1', name: '测试 · 二人接龙 · 12:00', notice: '' }, changes: [] }
            : body.endpoint === 'room-progress'
              ? [{ callId: 'c1', replies: [
                { botId: 'b1', name: '子鼠 · 行情观察台', text: '1 号交 3.14' },
                { botId: 'b2', name: '丑牛 · 事件监听台', text: '2 号交 2.72' }
              ], speaking: [] }]
              : null
      return new Response(JSON.stringify({ ok: true, value }), {
        status: 200,
        headers: { 'content-type': 'application/json', 'set-cookie': 'sid=abc; Path=/' }
      })
    }) as unknown as typeof fetch

    setSelfTestMemberSelector((usable) => [...usable])
    const events: GroupTaskSinkEvent[] = []
    setGroupTaskSink((event) => { events.push(event) })

    let now = 0
    const runner = createGroupSelfTestRunner({
      ensureRunning: async () => ({ state: 'ready', url: 'http://127.0.0.1:9000/' }),
      fetchImpl,
      deadlineMs: 300,
      pollMs: 100,
      now: () => now,
      sleep: async (ms: number) => { now += ms }
    })
    const result = await runner()

    expect(result.ok).toBe(true)
    expect(result.steps.map((step) => step.data)).toEqual(['1 号交 3.14', '2 号交 2.72'])
    // 平台只发一条开场（第二个人由成员自己交）；群名三段合规，**时刻由运行时统一补到秒**（2026-12-13 用户）。
    expect(served.filter((call) => call.endpoint === 'send')).toHaveLength(1)
    const createPayload = served.find((call) => call.endpoint === 'create-room')?.payload as { name: string } | undefined
    expect(createPayload?.name ?? '').toMatch(/^小道童 · 测试群能力 · 二人接龙 \d{2}:\d{2}:\d{2}$/u)
    // 一条主记录两版 + 结束推一次：这就是「状态逐句更新、折叠后只显示最新一版」。
    // 一条主记录逐版演进（进行中 → 群已建好已点名 → 第一棒已交）+ 结束推一次。
    expect(events.map((event) => event.kind === 'record' ? `${event.kind}:${String(event.revision.revision)}` : event.kind))
      .toEqual(['record:1', 'record:2', 'record:3', 'notify'])
  })
})
