import { describe, expect, it } from 'vitest'

import { createDsBotChat, extractNewReply } from './bypassEmbedDsBotChat'

/** 频道用的「一句话进去、一句话出来」端口：五类失败分开、回复靠轮询、超时不靠 sleep 计时。 */

const URL_OK = 'http://127.0.0.1:5000/?token=t'

function handshake(status = 200): Response {
  return new Response('', { status })
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

const bots = async () => [{ id: 'session-chief', name: '小道童一卦' }]

function make(over: Partial<Parameters<typeof createDsBotChat>[0]> = {}) {
  return createDsBotChat({
    ensureChild: async () => ({ ok: true, url: URL_OK }),
    readBots: bots,
    fetchImpl: async () => handshake(),
    pollMs: 1,
    ...over
  })
}

describe('对旁路 bot 说一句话：五类失败分开', () => {
  it('子进程没起来 → child-not-running', async () => {
    const chat = make({ ensureChild: async () => ({ ok: false, detail: 'not attached' }) })
    await expect(chat.sendToDsBot({ conversationKey: 'tg:1', text: 'hi' })).resolves.toEqual({
      ok: false, kind: 'child-not-running', detail: 'not attached'
    })
  })

  it('握手 401 → auth-rejected', async () => {
    const chat = make({ fetchImpl: async () => handshake(401) })
    await expect(chat.sendToDsBot({ conversationKey: 'tg:1', text: 'hi' })).resolves.toMatchObject({ ok: false, kind: 'auth-rejected' })
  })

  it('找不到主 Bot → bot-missing（不是「没人回」）', async () => {
    const chat = make({ readBots: async () => [] })
    await expect(chat.sendToDsBot({ conversationKey: 'tg:1', text: 'hi' })).resolves.toMatchObject({ ok: false, kind: 'bot-missing' })
  })

  it('send 非 200 → send-failed', async () => {
    const chat = make({
      fetchImpl: async (_url, init) => {
        if ((init?.method ?? 'GET') === 'GET') return handshake()
        const body = JSON.parse(String(init?.body)) as { endpoint: string }
        return body.endpoint === 'send' ? json({}, 500) : json({ messages: [] })
      }
    })
    await expect(chat.sendToDsBot({ conversationKey: 'tg:1', text: 'hi' })).resolves.toMatchObject({ ok: false, kind: 'send-failed' })
  })

  it('一直等不到回复 → timeout（假时钟，不用 sleep 计时）', async () => {
    let clock = 0
    const chat = make({
      timeoutMs: 10,
      pollMs: 1,
      now: () => clock,
      sleep: async (ms) => { clock += ms },
      fetchImpl: async (_url, init) => {
        if ((init?.method ?? 'GET') === 'GET') return handshake()
        return json({ messages: [{ id: 'm1', role: 'user', text: 'hi' }] })
      }
    })
    await expect(chat.sendToDsBot({ conversationKey: 'tg:1', text: 'hi' })).resolves.toMatchObject({ ok: false, kind: 'timeout' })
  })
})

describe('对旁路 bot 说一句话：拿到回复', () => {
  it('发送后轮询到新的助手消息 → ok + 文本', async () => {
    let phase = 0
    const chat = make({
      timeoutMs: 50,
      now: () => 0,
      sleep: async () => { phase += 1 },
      fetchImpl: async (_url, init) => {
        if ((init?.method ?? 'GET') === 'GET') return handshake()
        const body = JSON.parse(String(init?.body)) as { endpoint: string }
        if (body.endpoint === 'send') {
          phase = 1
          return json({ ok: true, value: {} })
        }
        // 基线那次（phase=0）只有一条旧消息；发送后（phase>=1）多出助手回复
        return json({
          messages: phase === 0
            ? [{ id: 'old', role: 'assistant', text: '更早的一句话' }]
            : [{ id: 'old', role: 'assistant', text: '更早的一句话' }, { id: 'new', role: 'assistant', text: '我给你看一下。' }]
        })
      }
    })
    await expect(chat.sendToDsBot({ conversationKey: 'tg:1', text: 'hi' })).resolves.toEqual({ ok: true, text: '我给你看一下。' })
  })

  it('只取模型侧：最后一条是 user 时往回找', () => {
    expect(extractNewReply([{ role: 'assistant', text: 'A' }, { role: 'user', text: 'B' }])).toBe('A')
    expect(extractNewReply([{ role: 'user', text: 'B' }])).toBeNull()
  })
})
