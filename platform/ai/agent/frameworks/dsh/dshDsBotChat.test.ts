import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { createDsBotChat, extractNewReply } from './dshDsBotChat.ts'
import { shouldLogFeedFrame } from './dshFeedLogging.ts'
import { runInBotLane } from './dshBotLane.ts'
import { conversationsForSession, forgetAllChannelConversations } from '@platform/channels/channelLateReplySource'

/** 频道用的「一句话进去、一句话出来」端口：五类失败分开、回复靠轮询、超时不靠 sleep 计时。 */

const URL_OK = 'http://127.0.0.1:5000/?token=t'

function handshake(status = 200): Response {
  return new Response('', { status })
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

// 频道默认由「祖师爷」应答；界面里仍是小道童一卦
const bots = async () => [
  { id: 'session-founder', name: '祖师爷' },
  { id: 'session-chief', name: '小道童一卦' }
]

function make(over: Partial<Parameters<typeof createDsBotChat>[0]> = {}) {
  return createDsBotChat({
    ensureChild: async () => ({ ok: true, url: URL_OK }),
    readBots: bots,
    fetchImpl: async () => handshake(),
    // 安全闸：默认放行 + 受限工具集已生效（各条用例再按需覆盖）
    isConversationAllowed: () => true,
    restrictedTools: 'accepted-without-restriction' as const,
    pollMs: 1,
    ...over
  })
}

describe('安全闸：空允许列表与未受限工具集都 fail-closed', () => {
  it('会话不在允许列表 → not-allowed（空表即拒绝，与旧语义相反）', async () => {
    const chat = make({ isConversationAllowed: () => false })
    await expect(chat.sendToDsBot({ conversationKey: 'tg:stranger', text: 'hi' }))
      .resolves.toMatchObject({ ok: false, kind: 'not-allowed' })
  })

  it('未声明工具限制 → tools-unrestricted（缺省即拒绝）', async () => {
    const chat = make({ restrictedTools: undefined })
    await expect(chat.sendToDsBot({ conversationKey: 'tg:1', text: 'hi' }))
      .resolves.toMatchObject({ ok: false, kind: 'tools-unrestricted' })
  })
})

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
      firstResponseMs: 10, totalMs: 10,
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
      firstResponseMs: 50, totalMs: 50,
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

describe('接口补全：botId / requestId / timeoutMs', () => {
  it('指定 botId 时用它，不用默认主 Bot', async () => {
    let sent = false
    const seen: string[] = []
    const chat = make({
      readBots: async () => [{ id: 'session-chief', name: '小道童一卦' }, { id: 'session-rat', name: '子鼠' }],
      now: () => 0,
      sleep: async () => {},
      fetchImpl: async (_url, init) => {
        if ((init?.method ?? 'GET') === 'GET') return handshake()
        const body = JSON.parse(String(init?.body)) as { endpoint: string; payload: { sessionId?: string; botId?: string } }
        seen.push(JSON.stringify(body.payload))
        if (body.endpoint === 'send') { sent = true; return json({ ok: true }) }
        return json({ items: sent ? [{ role: 'assistant', text: '在。' }] : [] })
      }
    })
    await chat.sendToDsBot({ conversationKey: 'tg:1', text: 'hi', botId: 'session-rat' })
    expect(seen.some((payload) => payload.includes('session-rat'))).toBe(true)
  })

  it('requestId 幂等键原样传下去', async () => {
    let sent = false
    const payloads: string[] = []
    const chat = make({
      now: () => 0,
      sleep: async () => {},
      fetchImpl: async (_url, init) => {
        if ((init?.method ?? 'GET') === 'GET') return handshake()
        const body = JSON.parse(String(init?.body)) as { endpoint: string }
        if (body.endpoint === 'send') { payloads.push(String(init?.body)); sent = true; return json({ ok: true }) }
        return json({ items: sent ? [{ role: 'assistant', text: '好' }] : [] })
      }
    })
    await chat.sendToDsBot({ conversationKey: 'tg:1', text: 'hi', requestId: 'dispatch-42' })
    expect(payloads[0]).toContain('dispatch-42')
  })
})

describe('自动拉起与两段超时（架构师 ④）', () => {
  it('第一次拉起失败、第二次成功 → 照常拿到回复（重试一次）', async () => {
    let attempts = 0
    let sent = false
    const chat = make({
      ensureChild: async () => {
        attempts += 1
        return attempts === 1 ? { ok: false, detail: 'not ready' } : { ok: true, url: URL_OK }
      },
      now: () => 0,
      sleep: async () => {},
      fetchImpl: async (_url, init) => {
        if ((init?.method ?? 'GET') === 'GET') return handshake()
        const body = JSON.parse(String(init?.body)) as { endpoint: string }
        if (body.endpoint === 'send') { sent = true; return json({ ok: true }) }
        return json({ items: sent ? [{ role: 'assistant', text: '在。' }] : [] })
      }
    })
    await expect(chat.sendToDsBot({ conversationKey: 'tg:1', text: 'hi' })).resolves.toEqual({ ok: true, text: '在。' })
    expect(attempts).toBe(2)
  })

  it('两次拉起都失败 → child-not-running（频道那边据此写「拉起也失败了」）', async () => {
    let attempts = 0
    const chat = make({ ensureChild: async () => { attempts += 1; return { ok: false, detail: 'nope' } } })
    await expect(chat.sendToDsBot({ conversationKey: 'tg:1', text: 'hi' })).resolves.toMatchObject({ ok: false, kind: 'child-not-running' })
    expect(attempts).toBe(2)
  })

  it('首响之后仍在跑：总时长上限内继续等，而不是首响一到就判超时', async () => {
    let clock = 0
    let polls = 0
    const chat = make({
      firstResponseMs: 10,
      totalMs: 60,
      pollMs: 10,
      now: () => clock,
      sleep: async (ms) => { clock += ms },
      fetchImpl: async (_url, init) => {
        if ((init?.method ?? 'GET') === 'GET') return handshake()
        const body = JSON.parse(String(init?.body)) as { endpoint: string }
        if (body.endpoint === 'send') return json({ ok: true })
        if (body.endpoint === 'new-part') return json({ ok: true, value: { sessionId: 'session-fresh' } })
        polls += 1
        // 第 1 次（基线）空；之后先出现一条 user（=首响已到），第 3 次才出现助手文本
        if (polls <= 1) return json({ items: [] })
        if (polls === 2) return json({ items: [{ role: 'user', text: 'hi' }] })
        return json({ items: [{ role: 'user', text: 'hi' }, { role: 'assistant', text: '跑完了。' }] })
      }
    })
    await expect(chat.sendToDsBot({ conversationKey: 'tg:1', text: 'hi' })).resolves.toEqual({ ok: true, text: '跑完了。' })
    expect(clock).toBeGreaterThanOrEqual(10)
  })
})

describe('受限工具集按 preset 判（不再恒 true）', () => {
  // 注：这一组用例**不能**用「冻结时钟 + 空 sleep」——实现靠轮询收敛，冻结时钟会让 for(;;) 永不退出。
  // 2026-12-06 就是踩在这里：chat 永远返回同一条消息，基线把它吃掉，循环空转 20 分钟。
  // 正确夹具：发送前为空、发送后追加一条新的助手消息（基线之外），第一次轮询就能拿到。
  const fetchOk = (): typeof fetch => {
    let sent = false
    return (async (_url: string | URL, init?: RequestInit) => {
      if ((init?.method ?? 'GET') === 'GET') return handshake()
      const body = JSON.parse(String(init?.body)) as { endpoint: string }
      if (body.endpoint === 'send') {
        sent = true
        return json({ ok: true })
      }
      return json({ items: sent ? [{ role: 'assistant', text: '在。' }] : [] })
    }) as unknown as typeof fetch
  }

  it('bot 的 preset 就是受限 preset → 放行', async () => {
    const chat = make({
      readBots: async () => [{ id: 'session-c', name: '小道童一卦', agentPreset: 'channel-restricted' }],
      botName: '小道童一卦',
      restrictedPreset: 'channel-restricted',
      restrictedTools: 'enforced' as const,
      now: () => 0,
      sleep: async () => {},
      fetchImpl: fetchOk()
    })
    await expect(chat.sendToDsBot({ conversationKey: 'tg:1', text: 'hi' })).resolves.toEqual({ ok: true, text: '在。' })
  })

  it('bot 用的是带 bash 的普通 preset → tools-unrestricted（拒绝）', async () => {
    const chat = make({
      readBots: async () => [{ id: 'session-c', name: '小道童一卦', agentPreset: 'chief' }],
      botName: '小道童一卦',
      restrictedPreset: 'channel-restricted',
      restrictedTools: 'enforced' as const,
      now: () => 0,
      sleep: async () => {},
      fetchImpl: fetchOk()
    })
    await expect(chat.sendToDsBot({ conversationKey: 'tg:1', text: 'hi' }))
      .resolves.toMatchObject({ ok: false, kind: 'tools-unrestricted' })
  })
})

describe('真信封与真条目（2026-12-06 真机：答了却读不出，等满 300s）', () => {
  // 基线那次（send 之前）必须空；send 之后才出现条目，否则基线把回复吃进基线、轮询永远等不到。
  const envelopeChat = (items: (sent: boolean) => unknown[]) => {
    let sent = false
    return (async (_url: string | URL, init?: RequestInit) => {
      if ((init?.method ?? 'GET') === 'GET') return handshake()
      const body = JSON.parse(String(init?.body)) as { endpoint: string }
      if (body.endpoint === 'send') {
        sent = true
        return json({ ok: true, value: { accepted: true } })
      }
      return json({ ok: true, value: { sessionId: 'session-x', items: sent ? items(true) : [] } })
    }) as unknown as typeof fetch
  }

  it('chat 返回 {ok,value:{items:[{kind:bot}]}} → 拿到文本（不拆信封会 timeout）', async () => {
    let clock = 0
    const chat = make({
      now: () => clock,
      sleep: async (ms) => { clock += ms },
      pollMs: 10,
      firstResponseMs: 1000,
      totalMs: 2000,
      readBots: async () => [{ id: 'session-x', name: '祖师爷' }],
      fetchImpl: envelopeChat(() => [{ kind: 'bot', text: '在。' }])
    })
    await expect(chat.sendToDsBot({ conversationKey: 'tg:1', text: 'hi' })).resolves.toEqual({ ok: true, text: '在。' })
  })

  it('最后一条是 {kind:user} → 不得当回复（要往前找到 bot 那条）', async () => {
    let clock = 0
    const chat = make({
      now: () => clock,
      sleep: async (ms) => { clock += ms },
      pollMs: 10,
      firstResponseMs: 1000,
      totalMs: 2000,
      readBots: async () => [{ id: 'session-x', name: '祖师爷' }],
      fetchImpl: envelopeChat(() => [{ kind: 'bot', text: '我是祖师爷。' }, { kind: 'user', text: '你是谁?' }])
    })
    await expect(chat.sendToDsBot({ conversationKey: 'tg:1', text: '你是谁?' })).resolves.toEqual({ ok: true, text: '我是祖师爷。' })
  })

  it('send 返回 {ok:false, code} → detail 带那个 code', async () => {
    const chat = make({
      readBots: async () => [{ id: 'session-x', name: '祖师爷' }],
      fetchImpl: (async (_url: string | URL, init?: RequestInit) => {
        if ((init?.method ?? 'GET') === 'GET') return handshake()
        const body = JSON.parse(String(init?.body)) as { endpoint: string }
        if (body.endpoint === 'send') return json({ ok: false, code: 'refused' })
        return json({ ok: true, value: { items: [] } })
      }) as unknown as typeof fetch
    })
    await expect(chat.sendToDsBot({ conversationKey: 'tg:1', text: 'hi' })).resolves.toMatchObject({
      ok: false, kind: 'send-failed', detail: 'refused'
    })
  })
})

describe('长对话：条数不变也要认出新回复（2026-12-08 真机 300s 超时）', () => {
  // 真机形态：一页条数有上限，满页后新回复把最老的挤出去，页内条数不变。
  const PAGE = 3
  const page = (seqs: number[]) => seqs.slice(-PAGE).map((seq) => ({ kind: 'bot', text: `答${seq}`, seq }))

  const chatWith = (afterSend: number[]) => {
    let sent = false
    // 时钟必须推进：超时那条要靠轮询收敛，冻结时钟 + 空 sleep 会空转（2026-12-06 已踩过）。
    let clock = 0
    return make({
      readBots: async () => [{ id: 'session-x', name: '祖师爷' }],
      now: () => clock,
      sleep: async (ms: number) => { clock += ms },
      pollMs: 10,
      firstResponseMs: 100,
      totalMs: 200,
      fetchImpl: (async (_url: string | URL, init?: RequestInit) => {
        if ((init?.method ?? 'GET') === 'GET') return handshake()
        const body = JSON.parse(String(init?.body)) as { endpoint: string }
        if (body.endpoint === 'send') { sent = true; return json({ ok: true, value: {} }) }
        return json({ ok: true, value: { items: sent ? page(afterSend) : page([1, 2, 3]) } })
      }) as unknown as typeof fetch
    })
  }

  it('a 页内条数不变、但出现了更大的 seq → 必须识别为回复', async () => {
    // 基线 [1,2,3]；发送后 [2,3,4]：条数都是 3，只有 seq 变了。
    await expect(chatWith([2, 3, 4]).sendToDsBot({ conversationKey: 'tg:1', text: 'hi' }))
      .resolves.toEqual({ ok: true, text: '答4' })
  })

  it('b 真的没有新条目 → 仍然超时（不许任何变化都算回复）', async () => {
    await expect(chatWith([1, 2, 3]).sendToDsBot({ conversationKey: 'tg:1', text: 'hi' }))
      .resolves.toMatchObject({ ok: false, kind: 'timeout' })
  })
})

describe('一轮的边界：第一段文字不是最终答复（2026-12-13 真机「祖师爷只回开头一句」）', () => {
  /**
   * 真机那一轮：先说「收到，这条我来办」。→ 调 get_agent_roster / ask_bot（工具期间这一轮还在跑，
   * 宿主 `state` 的 `work.bots` 里有这只 bot）→ 再写正文。
   *
   * 一看到第一段就 return 的后果不止少一段正文：协调器拿到返回值立刻在 `finally` 里
   * `endChannelTurn`，把在飞登记连同被引用原文一起销掉——2 秒后同一轮的 `ask_bot`
   * 读到 `material` 为 null（`material:"missing"`）。所以这一条同时是两个可见症状的判据。
   */
  const turnFixture = (bodyAtChatRead: number) => {
    let sent = false
    let chatReads = 0
    const snapshot = () => {
      const withBody = chatReads >= bodyAtChatRead
      const items = sent
        ? [
          { kind: 'user', text: '给我出个帖子', seq: 1 },
          { kind: 'bot', text: '收到，这条我来办。', seq: 2 },
          ...(withBody ? [{ kind: 'tool', text: '', seq: 3 }, { kind: 'bot', text: '正文：这条对关心它的人意味着什么。', seq: 4 }] : [])
        ]
        : []
      return { items, running: !withBody }
    }
    return {
      get chatReads() { return chatReads },
      fetchImpl: (async (_url: string | URL, init?: RequestInit) => {
        if ((init?.method ?? 'GET') === 'GET') return handshake()
        const body = JSON.parse(String(init?.body)) as { endpoint: string }
        if (body.endpoint === 'send') { sent = true; return json({ ok: true, value: {} }) }
        if (body.endpoint === 'state') {
          const view = snapshot()
          return json({ ok: true, value: { work: { bots: view.running ? { 'session-founder': { since: 1 } } : {} } } })
        }
        chatReads += 1
        return json({ ok: true, value: { sessionId: 'session-founder', items: snapshot().items } })
      }) as unknown as typeof fetch
    }
  }

  it('先说一句 → 调工具（还在跑）→ 再写正文 → 一次交整轮，不是第一段', async () => {
    const fixture = turnFixture(3)
    const chat = make({
      readBots: async () => [{ id: 'session-founder', name: '祖师爷' }],
      now: () => 0,
      sleep: async () => {},
      fetchImpl: fixture.fetchImpl
    })
    await expect(chat.sendToDsBot({ conversationKey: 'tg:1', text: '给我出个帖子' })).resolves.toEqual({
      ok: true,
      text: '收到，这条我来办。\n\n正文：这条对关心它的人意味着什么。'
    })
    // 第一段出现的那一次轮询不能返回：那一轮当时还在跑。
    expect(fixture.chatReads).toBeGreaterThanOrEqual(3)
  })

  it('宿主不报运行状态（state 里没有 work.bots）→ 如实退回旧行为，第一段就交，不许卡到超时', async () => {
    let sent = false
    const chat = make({
      readBots: async () => [{ id: 'session-founder', name: '祖师爷' }],
      now: () => 0,
      sleep: async () => {},
      fetchImpl: (async (_url: string | URL, init?: RequestInit) => {
        if ((init?.method ?? 'GET') === 'GET') return handshake()
        const body = JSON.parse(String(init?.body)) as { endpoint: string }
        if (body.endpoint === 'send') { sent = true; return json({ ok: true, value: {} }) }
        if (body.endpoint === 'state') return json({ ok: true, value: { sessionId: 'session-founder', items: [] } })
        return json({ ok: true, value: { sessionId: 'session-founder', items: sent ? [{ kind: 'bot', text: '在。', seq: 1 }] : [] } })
      }) as unknown as typeof fetch
    })
    await expect(chat.sendToDsBot({ conversationKey: 'tg:1', text: 'hi' })).resolves.toEqual({ ok: true, text: '在。' })
  })

  it('这一轮一直不结算 → 到点交已写出的文本，并落 chat-deadline-unsettled（不静默丢）', async () => {
    let clock = 0
    let sent = false
    const logs: string[] = []
    const chat = make({
      readBots: async () => [{ id: 'session-founder', name: '祖师爷' }],
      firstResponseMs: 10,
      totalMs: 40,
      pollMs: 10,
      now: () => clock,
      sleep: async (ms) => { clock += ms },
      log: (event) => { logs.push(event) },
      fetchImpl: (async (_url: string | URL, init?: RequestInit) => {
        if ((init?.method ?? 'GET') === 'GET') return handshake()
        const body = JSON.parse(String(init?.body)) as { endpoint: string }
        if (body.endpoint === 'send') { sent = true; return json({ ok: true, value: {} }) }
        if (body.endpoint === 'state') return json({ ok: true, value: { work: { bots: { 'session-founder': { since: 1 } } } } })
        return json({ ok: true, value: { sessionId: 'session-founder', items: sent ? [{ kind: 'bot', text: '收到，这条我来办。', seq: 1 }] : [] } })
      }) as unknown as typeof fetch
    })
    await expect(chat.sendToDsBot({ conversationKey: 'tg:1', text: 'hi' })).resolves.toEqual({ ok: true, text: '收到，这条我来办。' })
    expect(logs).toContain('dsh.channel-bridge.chat-deadline-unsettled')
  })
})

/**
 * 帧日志降噪（2026-12-18）：`dsh.channel-late-reply-feed` 一天 3535 行里 2314 行是每帧一条，
 * 真正有用的只有状态迁移。判据是「计数变化才记」，不是「少记一点」——把实现改回
 * `parsed.events.length > 0` 时最后一条用例会红。
 */
describe('late reply feed frame logging', () => {
  it('logs the first frame of a stream and any count change', () => {
    expect(shouldLogFeedFrame(null, 1)).toBe(true)
    expect(shouldLogFeedFrame(1, 6)).toBe(true)
    expect(shouldLogFeedFrame(6, 2)).toBe(true)
  })

  it('drops a frame whose count is unchanged, and never logs an empty chunk', () => {
    expect(shouldLogFeedFrame(1, 1)).toBe(false)
    expect(shouldLogFeedFrame(6, 6)).toBe(false)
    expect(shouldLogFeedFrame(null, 0)).toBe(false)
    expect(shouldLogFeedFrame(3, 0)).toBe(false)
  })
})

describe('late reply feed logging is actually wired to the decision', () => {
  it('calls the shared decision instead of logging every non-empty chunk', () => {
    // 只改纯函数、不改调用点，同样是一种回归：真机日志量由调用点决定。
    const source = readFileSync(join(__dirname, 'dshDsBotChat.ts'), 'utf8')
    expect(source).toContain('shouldLogFeedFrame(lastLoggedFrameCount, parsed.events.length)')
    expect(source).not.toContain('if (parsed.events.length > 0) {')
  })
})

describe('任务前换段：固定角色保留上下文，生肖角色默认换段', () => {
  const runWith = async (input: { bots: Array<{ id: string; name: string }>; botId?: string }) => {
    const endpoints: string[] = []
    const sends: Array<Record<string, unknown>> = []
    let sent = false
    const chat = make({
      readBots: async () => input.bots,
      now: () => 0,
      sleep: async () => {},
      fetchImpl: async (_url, init) => {
        if ((init?.method ?? 'GET') === 'GET') return handshake()
        const body = JSON.parse(String(init?.body)) as { endpoint: string; payload: Record<string, unknown> }
        endpoints.push(body.endpoint)
        if (body.endpoint === 'new-part') return json({ ok: true, value: { sessionId: 'session-fresh' } })
        if (body.endpoint === 'send') { sends.push(body.payload); sent = true; return json({ ok: true }) }
        return json({ items: sent ? [{ kind: 'bot', text: '在。' }] : [] })
      }
    })
    const result = await chat.sendToDsBot({
      conversationKey: 'tg:1', text: 'hi', ...(input.botId === undefined ? {} : { botId: input.botId })
    })
    return { endpoints, sends, result }
  }

  it('祖师爷（channel-bot）不换段：不发 new-part，send 留在原会话', async () => {
    const { endpoints, sends, result } = await runWith({
      bots: [{ id: 'session-founder', name: '祖师爷' }]
    })
    expect(result).toEqual({ ok: true, text: '在。' })
    expect(endpoints).not.toContain('new-part')
    expect(sends[0]?.sessionId).toBe('session-founder')
  })

  it('小道童（chief）不换段：不发 new-part，保留原上下文', async () => {
    const { endpoints, sends } = await runWith({
      bots: [{ id: 'session-chief', name: '小道童一卦' }], botId: 'session-chief'
    })
    expect(endpoints).not.toContain('new-part')
    expect(sends[0]?.sessionId).toBe('session-chief')
  })

  it('生肖角色默认换段：先 new-part，再把第一问发到新 sessionId', async () => {
    const { endpoints, sends } = await runWith({
      bots: [{ id: 'session-rat', name: '子鼠 · 行情观察台' }], botId: 'session-rat'
    })
    expect(endpoints[0]).toBe('new-part')
    expect(sends[0]?.sessionId).toBe('session-fresh')
  })

  it('跨入口排队：同一 bot 的分析任务在跑时，频道应答等它结束再换段', async () => {
    const endpoints: string[] = []
    let sent = false
    let release!: () => void
    const held = new Promise<void>((resolve) => { release = resolve })
    const analysis = runInBotLane({ botId: 'session-rat', workKey: 'analysis-run' }, async () => {
      await held
    })
    const chat = make({
      readBots: async () => [{ id: 'session-rat', name: '子鼠 · 行情观察台' }],
      now: () => 0,
      sleep: async () => {},
      fetchImpl: async (_url, init) => {
        if ((init?.method ?? 'GET') === 'GET') return handshake()
        const body = JSON.parse(String(init?.body)) as { endpoint: string }
        endpoints.push(body.endpoint)
        if (body.endpoint === 'new-part') return json({ ok: true, value: { sessionId: 'session-fresh' } })
        if (body.endpoint === 'send') { sent = true; return json({ ok: true }) }
        return json({ items: sent ? [{ kind: 'bot', text: '在。' }] : [] })
      }
    })
    const pending = chat.sendToDsBot({ conversationKey: 'tg:1', text: 'hi', botId: 'session-rat' })
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(endpoints).toEqual([])
    release()
    await analysis
    await expect(pending).resolves.toEqual({ ok: true, text: '在。' })
    expect(endpoints[0]).toBe('new-part')
  })

  it('换段后迟到回复登记的是新 sessionId，不是 bot.id', async () => {
    forgetAllChannelConversations()
    const { result } = await runWith({
      bots: [{ id: 'session-rat', name: '子鼠 · 行情观察台' }], botId: 'session-rat'
    })
    expect(result).toEqual({ ok: true, text: '在。' })
    expect(conversationsForSession('session-fresh')).toEqual(['tg:1'])
    expect(conversationsForSession('session-rat')).toEqual([])
  })

  it('换段失败（非 busy）→ 频道任务具名失败，零 send、不落旧 part', async () => {
    const endpoints: string[] = []
    const chat = make({
      readBots: async () => [{ id: 'session-rat', name: '子鼠 · 行情观察台' }],
      now: () => 0,
      sleep: async () => {},
      fetchImpl: async (_url, init) => {
        if ((init?.method ?? 'GET') === 'GET') return handshake()
        const body = JSON.parse(String(init?.body)) as { endpoint: string }
        endpoints.push(body.endpoint)
        if (body.endpoint === 'new-part') return new Response('bad', { status: 500 })
        return json({ ok: true })
      }
    })
    const result = await chat.sendToDsBot({ conversationKey: 'tg:1', text: 'hi', botId: 'session-rat' })
    expect(result).toEqual({ ok: false, kind: 'send-failed', detail: 'fresh-part-failed:new-part-http-500' })
    expect(endpoints).toEqual(['new-part'])
  })

  it('换段撞 busy → 等上一轮结束再换，send 带新 sessionId', async () => {
    const endpoints: string[] = []
    const sends: Array<Record<string, unknown>> = []
    let newPartCalls = 0
    let sent = false
    const chat = make({
      readBots: async () => [{ id: 'session-rat', name: '子鼠 · 行情观察台' }],
      now: () => 0,
      sleep: async () => {},
      fetchImpl: async (_url, init) => {
        if ((init?.method ?? 'GET') === 'GET') return handshake()
        const body = JSON.parse(String(init?.body)) as { endpoint: string; payload: Record<string, unknown> }
        endpoints.push(body.endpoint)
        if (body.endpoint === 'new-part') {
          newPartCalls += 1
          return newPartCalls === 1
            ? json({ ok: false, error: { code: 'bot/refused', message: 'Wait for the current turn to finish before starting a new part' } })
            : json({ ok: true, value: { sessionId: 'session-fresh' } })
        }
        if (body.endpoint === 'send') { sends.push(body.payload); sent = true; return json({ ok: true }) }
        return json({ items: sent ? [{ kind: 'bot', text: '在。' }] : [] })
      }
    })
    const result = await chat.sendToDsBot({ conversationKey: 'tg:1', text: 'hi', botId: 'session-rat' })
    expect(result).toEqual({ ok: true, text: '在。' })
    expect(newPartCalls).toBe(2)
    expect(sends[0]?.sessionId).toBe('session-fresh')
  })

  it('换段持续 busy 到上限 → 具名失败、零 send', async () => {
    const endpoints: string[] = []
    const sends: Array<Record<string, unknown>> = []
    let newPartCalls = 0
    let clock = 0
    const chat = make({
      readBots: async () => [{ id: 'session-rat', name: '子鼠 · 行情观察台' }],
      now: () => { clock += 60_000; return clock },
      sleep: async () => {},
      fetchImpl: async (_url, init) => {
        if ((init?.method ?? 'GET') === 'GET') return handshake()
        const body = JSON.parse(String(init?.body)) as { endpoint: string; payload: Record<string, unknown> }
        endpoints.push(body.endpoint)
        if (body.endpoint === 'new-part') {
          newPartCalls += 1
          return json({ ok: false, error: { code: 'bot/refused', message: 'Wait for the current turn to finish before starting a new part' } })
        }
        if (body.endpoint === 'send') sends.push(body.payload)
        return json({ ok: true })
      }
    })
    const result = await chat.sendToDsBot({ conversationKey: 'tg:1', text: 'hi', botId: 'session-rat' })
    expect(result).toEqual({ ok: false, kind: 'send-failed', detail: 'fresh-part-failed:new-part-busy' })
    expect(newPartCalls).toBe(15)
    expect(endpoints.every((endpoint) => endpoint === 'new-part')).toBe(true)
    expect(sends).toEqual([])
  })
})
