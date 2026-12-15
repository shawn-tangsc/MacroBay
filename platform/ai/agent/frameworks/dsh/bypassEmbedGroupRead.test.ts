import { describe, expect, it } from 'vitest'

import { createGroupReader, GROUP_TAIL_DEFAULT_LIMIT, type GroupReaderDeps } from './bypassEmbedGroupRead.ts'

/**
 * 形状守卫：这一组用例钉的是「读到的到底是什么」——
 * 端点顺序、条目字段映射、以及**「我们没读到」不许伪装成「群里没人说话」**。
 *
 * 夹具字段按随包 ds-bot 0.4.9 源码写出（`mobile.js:143-161`、`channel.js:547`）。
 * 真机返回体若与夹具不同，实现要按真机改，**用例跟着改**——不许把它改成「什么都能过」。
 */

type Recorded = { endpoint: string; payload: unknown }

const jsonResponse = (body: unknown, status = 200) => ({
  ok: status >= 200 && status < 300,
  status,
  headers: { getSetCookie: () => ['dsh=session-ticket; Path=/'] },
  json: async () => body
}) as unknown as Response

function harness(handlers: Record<string, (payload: unknown) => Response>, childOk = true) {
  const calls: Recorded[] = []
  const fetchImpl = (async (input: unknown, init?: { method?: string; body?: string }) => {
    const url = String(input)
    if (!url.includes('/api/bot')) return jsonResponse({}, 200)
    const body = JSON.parse(init?.body ?? '{}') as { endpoint?: string; payload?: unknown }
    const endpoint = String(body.endpoint ?? '')
    calls.push({ endpoint, payload: body.payload })
    const handler = handlers[endpoint]
    // 没注册的端点：ds-bot 回 bot/not-found（不是 404、不是空值）
    if (handler === undefined) return jsonResponse({ ok: false, error: { code: 'bot/not-found' } })
    return handler(body.payload)
  }) as unknown as typeof fetch
  const deps: GroupReaderDeps = {
    ensureChild: async () => (childOk ? { ok: true as const, url: 'http://127.0.0.1:9/?token=t' } : { ok: false as const, detail: 'spawn failed' }),
    fetchImpl
  }
  return { reader: createGroupReader(deps), calls }
}

const STATE_ROOMS = {
  ok: true,
  value: {
    rooms: [
      { id: 'room-a', name: '一帖·美元', members: ['bot-1'] },
      { id: 'room-b', name: '一帖·黄金', members: ['bot-1'] }
    ]
  }
}

const stateHandler = () => () => jsonResponse(STATE_ROOMS)

describe('读群原文：入口与形状', () => {
  it('按群名读：先 state 后 room-chat，行里带发言人、时刻与账本序号', async () => {
    const { reader, calls } = harness({
      state: stateHandler(),
      'room-chat': () => jsonResponse({
        ok: true,
        value: {
          roomId: 'room-a',
          items: [
            { id: '0:0', kind: 'user', text: '开写', time: 1_000 },
            { id: '0:1', kind: 'event', event: 'started', time: 1_100 },
            { id: '0:2', kind: 'bot', name: '巳蛇 · 新闻编辑部', text: '驳回：这一单不值得写', time: 2_000, messageId: 'line:37' }
          ],
          cursor: null,
          running: false
        }
      })
    })

    const result = await reader.readTail({ ref: { name: '一帖·美元' } })
    expect(calls.map((call) => call.endpoint)).toEqual(['state', 'room-chat'])
    expect(calls[1]?.payload).toEqual({ roomId: 'room-a' })
    expect(result).toMatchObject({ ok: true, roomId: 'room-a', roomName: '一帖·美元' })
    if (!result.ok) throw new Error('expected ok')
    // 事件行不是人话，不进材料
    expect(result.lines).toHaveLength(2)
    expect(result.lines[1]).toEqual({
      seq: 37, who: '巳蛇 · 新闻编辑部', at: 2_000, text: '驳回：这一单不值得写', kind: 'bot'
    })
  })

  it('给 roomId 时不查 state：只发一次 room-chat', async () => {
    const { reader, calls } = harness({
      'room-chat': () => jsonResponse({ ok: true, value: { roomId: 'room-b', items: [{ kind: 'bot', name: '巳蛇', text: '稿', time: 5 }] } })
    })
    const result = await reader.readTail({ ref: { roomId: 'room-b' } })
    expect(calls.map((call) => call.endpoint)).toEqual(['room-chat'])
    expect(result).toMatchObject({ ok: true, roomId: 'room-b' })
  })

  it('只留尾部 N 条（limit 收紧到最近 2 条）', async () => {
    const items = Array.from({ length: 6 }, (_, index) => ({ kind: 'bot', name: '巳蛇', text: `第${index + 1}条`, time: index }))
    const { reader } = harness({ 'room-chat': () => jsonResponse({ ok: true, value: { roomId: 'room-b', items } }) })
    const result = await reader.readTail({ ref: { roomId: 'room-b' }, limit: 2 })
    if (!result.ok) throw new Error('expected ok')
    expect(result.lines.map((line) => line.text)).toEqual(['第5条', '第6条'])
  })

  it('不传 limit 时按默认条数留尾部（不是整群搬进来）', async () => {
    const items = Array.from({ length: GROUP_TAIL_DEFAULT_LIMIT + 5 }, (_, index) => ({ kind: 'bot', name: '巳蛇', text: `第${index + 1}条`, time: index }))
    const { reader } = harness({ 'room-chat': () => jsonResponse({ ok: true, value: { roomId: 'room-b', items } }) })
    const result = await reader.readTail({ ref: { roomId: 'room-b' } })
    if (!result.ok) throw new Error('expected ok')
    expect(result.lines).toHaveLength(GROUP_TAIL_DEFAULT_LIMIT)
    expect(result.lines[0]?.text).toBe('第6条')
  })
})

describe('读群原文：拿不到就是拿不到', () => {
  it('同名群不止一个：报 room-ambiguous，且不去读别人那个群', async () => {
    const { reader, calls } = harness({
      state: () => jsonResponse({ ok: true, value: { rooms: [{ id: 'r1', name: '一帖·美元' }, { id: 'r2', name: '一帖·美元' }] } }),
      'room-chat': () => jsonResponse({ ok: true, value: { items: [] } })
    })
    const result = await reader.readTail({ ref: { name: '一帖·美元' } })
    expect(result).toMatchObject({ ok: false, kind: 'room-ambiguous' })
    expect(calls.map((call) => call.endpoint)).toEqual(['state'])
  })

  it('群里找不到这个名字：room-not-found', async () => {
    const { reader } = harness({ state: stateHandler() })
    await expect(reader.readTail({ ref: { name: '一帖·不存在' } }))
      .resolves.toMatchObject({ ok: false, kind: 'room-not-found' })
  })

  it('端点不存在（契约变了）：shape-changed，不是空数组', async () => {
    const { reader } = harness({})
    const result = await reader.readTail({ ref: { name: '一帖·美元' } })
    expect(result).toMatchObject({ ok: false, kind: 'shape-changed' })
  })

  it('items 里条条都认不出：shape-changed，绝不返回空 lines 冒充「没人说话」', async () => {
    const { reader } = harness({
      'room-chat': () => jsonResponse({ ok: true, value: { roomId: 'room-b', items: [{ role: 'assistant', content: '换了字段名' }] } })
    })
    const result = await reader.readTail({ ref: { roomId: 'room-b' } })
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.kind).toBe('shape-changed')
    expect(result.detail).toContain('none understood')
  })

  it('群里确实没人说话时才是 ok + 空 lines（两种失败必须分开）', async () => {
    const { reader } = harness({ 'room-chat': () => jsonResponse({ ok: true, value: { roomId: 'room-b', items: [] } }) })
    await expect(reader.readTail({ ref: { roomId: 'room-b' } })).resolves.toEqual({ ok: true, roomId: 'room-b', roomName: null, lines: [] })
  })

  it('鉴权被拒：auth-rejected（不是「读到了空」）', async () => {
    const { reader } = harness({ 'room-chat': () => jsonResponse({ ok: false, error: { code: 'bot/unauthorized' } }, 401) })
    await expect(reader.readTail({ ref: { roomId: 'room-b' } })).resolves.toMatchObject({ ok: false, kind: 'auth-rejected' })
  })

  it('子进程拉不起来：child-not-running，可重试', async () => {
    const { reader } = harness({}, false)
    await expect(reader.readTail({ ref: { name: '一帖·美元' } })).resolves.toMatchObject({ ok: false, kind: 'child-not-running' })
  })
})
