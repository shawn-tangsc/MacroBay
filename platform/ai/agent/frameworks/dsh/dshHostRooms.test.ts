import { describe, expect, it } from 'vitest'

import { createHostRoomClient } from './dshHostRooms.ts'

/**
 * 宿主房间客户端的守卫（2026-12-12）：
 * 1. 三个端点各自打到宿主 `channel.js` 上的真实名字与 payload 形状（create-room / send / room-progress）；
 * 2. 失败回**具名原因**，不抛、不吞、不 mock 成功；
 * 3. 只建不删：客户端没有 delete/disband 这类出口。
 */
const okJson = (value: unknown): Response => new Response(JSON.stringify({ ok: true, value }), {
  status: 200,
  headers: { 'content-type': 'application/json', 'set-cookie': 'sid=abc; Path=/' }
})

const makeDeps = (routes: readonly { endpoint: string; response: () => Response }[]) => {
  const calls: Array<{ endpoint: string; payload: unknown }> = []
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input)
    if (init?.method !== 'POST') return new Response('', { status: 200, headers: { 'set-cookie': 'sid=abc; Path=/' } })
    const body = JSON.parse(String(init.body ?? '{}')) as { endpoint: string; payload: unknown }
    calls.push(body)
    const route = routes.find((candidate) => candidate.endpoint === body.endpoint)
    if (route === undefined) return new Response('', { status: 404 })
    void url
    return route.response()
  }) as unknown as typeof fetch
  return { calls, fetchImpl }
}

describe('宿主房间客户端', () => {
  it('新群/新会话不换段：建群与向新群发消息只打 create-room / send，绝不发 new-part', async () => {
    const { calls, fetchImpl } = makeDeps([
      { endpoint: 'create-room', response: () => okJson({ id: 'room-1', name: '新群' }) },
      { endpoint: 'send', response: () => okJson(null) }
    ])
    const client = createHostRoomClient({ ensureChild: async () => ({ ok: true, url: 'http://127.0.0.1:9000/' }), fetchImpl })
    await client.createRoom({ name: '新群', members: ['bot-a'] })
    await client.postMessage({ sessionId: 'room-1', text: '@bot-a 开工' })

    expect(calls.map((call) => call.endpoint)).toEqual(['create-room', 'send'])
    expect(calls.some((call) => call.endpoint === 'new-part')).toBe(false)
  })

  it('建群：create-room + { name, members }，回 room.id', async () => {
    const { calls, fetchImpl } = makeDeps([{ endpoint: 'create-room', response: () => okJson({ id: 'room-1', name: '测试 · 二人接龙 · 10:00' }) }])
    const client = createHostRoomClient({ ensureChild: async () => ({ ok: true, url: 'http://127.0.0.1:9000/' }), fetchImpl })
    const result = await client.createRoom({ name: '测试 · 二人接龙 · 10:00', members: ['bot-a', 'bot-b'] })
    expect(result).toEqual({ ok: true, value: { roomId: 'room-1', name: '测试 · 二人接龙 · 10:00' } })
    expect(calls[0]).toEqual({ endpoint: 'create-room', payload: { name: '测试 · 二人接龙 · 10:00', members: ['bot-a', 'bot-b'] } })
  })

  it('发消息：send + { sessionId, text }（@ 写在文本里）', async () => {
    const { calls, fetchImpl } = makeDeps([{ endpoint: 'send', response: () => okJson(null) }])
    const client = createHostRoomClient({ ensureChild: async () => ({ ok: true, url: 'http://127.0.0.1:9000/' }), fetchImpl })
    const result = await client.postMessage({ sessionId: 'room-1', text: '@白鳞 · 选题 请回复：编号 1' })
    expect(result).toEqual({ ok: true, value: null })
    expect(calls[0]).toEqual({ endpoint: 'send', payload: { sessionId: 'room-1', text: '@白鳞 · 选题 请回复：编号 1' } })
  })

  it('读进度：room-progress + { roomId }，映射 callId / replies / speaking', async () => {
    const { calls, fetchImpl } = makeDeps([{
      endpoint: 'room-progress',
      response: () => okJson([{ callId: 'c1', replies: [{ text: '编号 1' }], speaking: ['bot-a'] }])
    }])
    const client = createHostRoomClient({ ensureChild: async () => ({ ok: true, url: 'http://127.0.0.1:9000/' }), fetchImpl })
    const result = await client.progress('room-1')
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value).toEqual([{ callId: 'c1', replies: [{ text: '编号 1' }], speaking: ['bot-a'] }])
    expect(calls[0]).toEqual({ endpoint: 'room-progress', payload: { roomId: 'room-1' } })
  })

  it('宿主拒绝：回具名原因，不当成功', async () => {
    const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
      if (init?.method !== 'POST') return new Response('', { status: 200 })
      void input
      return new Response(JSON.stringify({ ok: false, error: { code: 'bot/invalid' } }), { status: 200 })
    }) as unknown as typeof fetch
    const client = createHostRoomClient({ ensureChild: async () => ({ ok: true, url: 'http://127.0.0.1:9000/' }), fetchImpl })
    expect(await client.createRoom({ name: 'x', members: [] })).toEqual({ ok: false, reason: 'create-room-refused: bot/invalid' })
  })

  it('读 state：state 端点，原样回', async () => {
    const { calls, fetchImpl } = makeDeps([{ endpoint: 'state', response: () => okJson({ bots: [{ id: 'a', name: 'A' }] }) }])
    const client = createHostRoomClient({ ensureChild: async () => ({ ok: true, url: 'http://127.0.0.1:9000/' }), fetchImpl })
    const result = await client.readState()
    expect(result).toEqual({ ok: true, value: { bots: [{ id: 'a', name: 'A' }] } })
    expect(calls[0]).toEqual({ endpoint: 'state', payload: {} })
  })

  it('宿主没起来：回 child-not-running，不去发请求', async () => {
    const { calls, fetchImpl } = makeDeps([])
    const client = createHostRoomClient({ ensureChild: async () => ({ ok: false, detail: 'spawn failed' }), fetchImpl })
    expect(await client.progress('room-1')).toEqual({ ok: false, reason: 'child-not-running: spawn failed' })
    expect(calls).toHaveLength(0)
  })

  it('只建不删：客户端没有 delete / disband 出口', async () => {
    const { fetchImpl } = makeDeps([])
    const client = createHostRoomClient({ ensureChild: async () => ({ ok: true, url: 'http://127.0.0.1:9000/' }), fetchImpl })
    // 2026-12-14 两笔加了口子，都是「往群里加/读」，不是删：
    // `addMembers`（6bdb7fe3b：建群只拉两只，初判后由小道童把写手拉进来）、
    // `rowsSince`（98a5d7e8e：读群改走账本 group-rows）。判据仍是「没有 delete / disband」。
    expect(Object.keys(client).sort()).toEqual(['addMembers', 'createRoom', 'groupNewPart', 'postMessage', 'progress', 'readState', 'roomIdByName', 'rowsSince', 'updateRoom'])
    expect(Object.keys(client).some((name) => /delete|disband/i.test(name))).toBe(false)
  })

  it('群内换段（group-new-part）：按 roomId/botIds 调宿主，漏出 switched/alreadyClean/skipped', async () => {
    const { calls, fetchImpl } = makeDeps([
      { endpoint: 'group-new-part', response: () => okJson({
        roomId: 'room-9',
        explicit: true,
        switched: [{ botId: 'bot-a', name: '墨鳞', previousSessionId: 's-old', sessionId: 's-new' }],
        alreadyClean: [{ botId: 'bot-b', name: '苍鳞' }],
        skipped: [{ botId: 'bot-c', name: '巳蛇', reason: 'busy' }]
      }) }
    ])
    const client = createHostRoomClient({ ensureChild: async () => ({ ok: true, url: 'http://127.0.0.1:1/api/bot' }), fetchImpl })
    const result = await client.groupNewPart!({ roomId: 'room-9', botIds: ['bot-a', 'bot-b', 'bot-c'] })
    expect(calls).toEqual([{ endpoint: 'group-new-part', payload: { roomId: 'room-9', botIds: ['bot-a', 'bot-b', 'bot-c'] } }])
    expect(result).toEqual({
      ok: true,
      value: {
        roomId: 'room-9',
        switched: [{ botId: 'bot-a', name: '墨鳞', previousSessionId: 's-old', sessionId: 's-new' }],
        alreadyClean: [{ botId: 'bot-b', name: '苍鳞' }],
        skipped: [{ botId: 'bot-c', name: '巳蛇', reason: 'busy' }]
      }
    })
  })

  it('设公告：update-room + { id, notice }（channel.js:1291-1307），只改传了的字段', async () => {
    const { calls, fetchImpl } = makeDeps([{
      endpoint: 'update-room',
      response: () => okJson({ room: { id: 'room-1', name: '测试群', notice: '本单分工：白鳞 选题' }, changes: ['notice'] })
    }])
    const client = createHostRoomClient({ ensureChild: async () => ({ ok: true, url: 'http://127.0.0.1:9000/' }), fetchImpl })
    const result = await client.updateRoom({ roomId: 'room-1', notice: '本单分工：白鳞 选题' })
    expect(result).toEqual({ ok: true, value: { roomId: 'room-1', name: '测试群', notice: '本单分工：白鳞 选题' } })
    // 没传 name 就不带 name：把 undefined 变成空串会真的把群名清掉。
    expect(calls[0]).toEqual({ endpoint: 'update-room', payload: { id: 'room-1', notice: '本单分工：白鳞 选题' } })
  })

  it('按群名解析 roomId：只在 state.rooms 里精确找名字，找不到回 null', async () => {
    const { calls, fetchImpl } = makeDeps([{
      endpoint: 'state',
      response: () => okJson({ bots: [], rooms: [{ id: 'room-1', name: '测试 · 二人接龙' }, { id: 'room-2', name: '测试 · 二人接龙 · 12:00' }] })
    }])
    const client = createHostRoomClient({ ensureChild: async () => ({ ok: true, url: 'http://127.0.0.1:9000/' }), fetchImpl })
    expect(await client.roomIdByName('测试 · 二人接龙 · 12:00')).toEqual({ ok: true, value: 'room-2' })
    expect(await client.roomIdByName('不存在的群')).toEqual({ ok: true, value: null })
    // 空名字不请求宿主（省一次往返，也不让「空名字匹配到第一个」这种事故发生）。
    const before = calls.length
    expect(await client.roomIdByName('   ')).toEqual({ ok: true, value: null })
    expect(calls.length).toBe(before)
  })
})
