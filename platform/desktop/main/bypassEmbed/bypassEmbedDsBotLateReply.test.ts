import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
  channelSessionCount,
  conversationsForSession,
  feedReconnectDelayMs,
  feedResumeQuery,
  createLateReplyWatcher,
  forgetAllChannelConversations,
  forgetChannelConversationsForSession,
  lateReplyOf,
  noteChannelConversation,
  parseSseChunk
} from './bypassEmbedDsBotLateReply'

/**
 * 迟到回复事件源的判据（2026-12-09）：
 * a 频道发起的会话、dispatch 之后又产出一轮 → 回调一次，conversationKey 与那次 dispatch 相同
 * b 同一 turn 重复产出 → 只回调一次
 * c 非频道来源的会话 → 一次都不回调
 * d 回调抛错 → 不抛出，且有一条具名日志
 */
const botItem = (seq: number, text: string) => ({ type: 'message', data: { sessionId: 'session-rabbit', item: { kind: 'bot', seq, text } } })

beforeEach(() => forgetAllChannelConversations())

describe('迟到回复：只认频道发起的会话', () => {
  it('a 登记过的会话 → 回调一次，且带同一个 conversationKey', async () => {
    const deliver = vi.fn(async (_event: { conversationKey: string; text: string; turnId: string }) => ({ state: 'delivered' }))
    const watcher = createLateReplyWatcher({ deliver })
    noteChannelConversation({ sessionId: 'session-rabbit', conversationKey: 'hash-1' })
    await watcher.onFeedEvent(botItem(7, '帖子写好了'))
    expect(deliver).toHaveBeenCalledOnce()
    expect(deliver.mock.calls[0]?.[0]).toMatchObject({ conversationKey: 'hash-1', text: '帖子写好了', turnId: 'seq:7' })
  })

  it('b 同一 turn 重复上报 → 只回调一次', async () => {
    const deliver = vi.fn(async () => ({ state: 'delivered' }))
    const watcher = createLateReplyWatcher({ deliver })
    noteChannelConversation({ sessionId: 'session-rabbit', conversationKey: 'hash-1' })
    await watcher.onFeedEvent(botItem(7, '帖子写好了'))
    await watcher.onFeedEvent(botItem(7, '帖子写好了'))
    expect(deliver).toHaveBeenCalledOnce()
  })

  it('c 没登记过的会话（DSH 界面里自己跑的）→ 一次都不回调', async () => {
    const deliver = vi.fn(async () => ({ state: 'delivered' }))
    const watcher = createLateReplyWatcher({ deliver })
    await watcher.onFeedEvent(botItem(7, '随便聊聊'))
    expect(deliver).not.toHaveBeenCalled()
  })

  it('e 同一个 session 登记了两个聊天 → 不猜，一条都不投，落 ambiguous 日志', async () => {
    const logs: Array<{ event: string; fields?: Record<string, unknown> }> = []
    const deliver = vi.fn(async () => ({ state: 'delivered' }))
    const watcher = createLateReplyWatcher({ deliver, log: (event, fields) => logs.push({ event, fields }) })
    noteChannelConversation({ sessionId: 'session-rabbit', conversationKey: 'hash-1' })
    noteChannelConversation({ sessionId: 'session-rabbit', conversationKey: 'hash-2' })
    await watcher.onFeedEvent(botItem(11, '写好了'))
    // 隐私级：这条正文属于其中一个聊天，投错就撤不回来。
    expect(deliver).not.toHaveBeenCalled()
    const ambiguous = logs.find((entry) => entry.event === 'bypass.channel-late-reply-ambiguous')
    expect(ambiguous?.fields).toMatchObject({ sessionId: 'session-rabbit', count: 2, turnId: 'seq:11' })
  })

  it('f 没登记过（重启后表是空的）→ 不投，但不是静默：落 skipped:no-session', async () => {
    const logs: Array<{ event: string; fields?: Record<string, unknown> }> = []
    const deliver = vi.fn(async () => ({ state: 'delivered' }))
    const watcher = createLateReplyWatcher({ deliver, log: (event, fields) => logs.push({ event, fields }) })
    await watcher.onFeedEvent(botItem(12, '写好了'))
    expect(deliver).not.toHaveBeenCalled()
    expect(logs).toEqual([
      { event: 'bypass.channel-late-reply-skipped', fields: { reason: 'no-session', turnId: 'seq:12' } }
    ])
  })

  it('d 回调抛错 → 不抛出，落一条具名日志', async () => {
    const logs: Array<{ event: string; fields?: Record<string, unknown> }> = []
    const watcher = createLateReplyWatcher({
      deliver: async () => { throw new Error('delivery exploded') },
      log: (event, fields) => logs.push({ event, fields })
    })
    noteChannelConversation({ sessionId: 'session-rabbit', conversationKey: 'hash-1' })
    await expect(watcher.onFeedEvent(botItem(9, '内容'))).resolves.toBeUndefined()
    expect(logs[0]?.event).toBe('bypass.channel-late-reply-failed')
    expect(JSON.stringify(logs[0]?.fields)).toContain('delivery exploded')
  })
})

describe('只取 bot 侧最终文本', () => {
  it('user 条目 / 空文本 / 工具输出都不算迟到回复', () => {
    expect(lateReplyOf({ sessionId: 's', item: { kind: 'user', text: '你好', seq: 1 } })).toBeNull()
    expect(lateReplyOf({ sessionId: 's', item: { kind: 'bot', text: '   ', seq: 2 } })).toBeNull()
    expect(lateReplyOf({ sessionId: 's', item: { kind: 'tool', text: 'output', seq: 3 } })).toBeNull()
    expect(lateReplyOf({ sessionId: 's', item: { kind: 'bot', text: '成稿', seq: 4 } })).toEqual({ sessionId: 's', text: '成稿', seq: 4 })
  })

  it('conversationsForSession：恰好一个聊天时给一条，多个时全给（由调用方决定不投）', () => {
    expect(conversationsForSession('session-rabbit')).toEqual([])
    noteChannelConversation({ sessionId: 'session-rabbit', conversationKey: 'hash-1' })
    expect(conversationsForSession('session-rabbit')).toEqual(['hash-1'])
    noteChannelConversation({ sessionId: 'session-rabbit', conversationKey: 'hash-2' })
    expect(conversationsForSession('session-rabbit')).toEqual(['hash-1', 'hash-2'])
    // 重启后表为空：返回空清单，不编、不取「最近一个」。
    forgetAllChannelConversations()
    expect(conversationsForSession('session-rabbit')).toEqual([])
  })

  it('登记表只增不猜：计数可观测', () => {
    noteChannelConversation({ sessionId: 'a', conversationKey: 'h1' })
    noteChannelConversation({ sessionId: 'b', conversationKey: 'h2' })
    noteChannelConversation({ sessionId: '', conversationKey: 'x' })
    expect(channelSessionCount()).toBe(2)
  })
})

describe('SSE 解析', () => {
  it('跨块的不完整帧留在 rest 里，下一块补上', () => {
    const first = parseSseChunk('event: message\ndata: {"a":1}\n\nevent: message\ndata: {"a"')
    expect(first.events).toHaveLength(1)
    const second = parseSseChunk(`${first.rest}:2}\n\n`)
    expect(second.events).toHaveLength(1)
    expect(second.events[0]?.data).toEqual({ a: 2 })
  })
})

describe('feed 断档补回（2026-12-09：服务端每 6 秒轮换，我们睡 30 秒丢了整段）', () => {
  it('帧带 id：解析出来，用于重连带 after / last-event-id', () => {
    const parsed = parseSseChunk('id: 4242\nevent: message\ndata: {"sessionId":"s","item":{"kind":"bot","seq":9,"text":"成稿"}}\n\n')
    expect(parsed.events[0]?.id).toBe('4242')
    expect(feedResumeQuery(parsed.events[0]?.id ?? null)).toBe('?after=4242')
  })

  it('正常轮换（流正常结束）→ 立刻重连；只有真错误才退避 30 秒', () => {
    expect(feedReconnectDelayMs({ endedCleanly: true })).toBe(0)
    expect(feedReconnectDelayMs({ endedCleanly: false })).toBe(30_000)
  })

  it('a 断档期间那条回复在重连后补到，且只投递一次（同一 turn 重放不重复）', async () => {
    const deliver = vi.fn(async () => ({ state: 'delivered' }))
    const watcher = createLateReplyWatcher({ deliver })
    noteChannelConversation({ sessionId: 'session-rabbit', conversationKey: 'hash-1' })
    const frame = 'id: 500\nevent: message\ndata: {"sessionId":"session-rabbit","item":{"kind":"bot","seq":31,"text":"第二段"}}\n\n'
    // 第一次连接没有这一帧；重连（after=500 之前）把它补回来。
    for (const event of parseSseChunk(frame).events) await watcher.onFeedEvent(event)
    // replay 同一 id 再来一次
    for (const event of parseSseChunk(frame).events) await watcher.onFeedEvent(event)
    expect(deliver).toHaveBeenCalledOnce()
  })

  it('b 首连不带 after；没有 id 时不编一个', () => {
    expect(feedResumeQuery(null)).toBe('')
    expect(feedResumeQuery('')).toBe('')
  })
})

describe('角色重置后旧会话不再投到手机（2026-12-10）', () => {
  it('清掉那只的登记 → 它之后产出的文本一条都不回调，并留 skipped:no-session', async () => {
    const logs: Array<{ event: string; fields?: Record<string, unknown> }> = []
    const deliver = vi.fn(async () => ({ state: 'delivered' }))
    const watcher = createLateReplyWatcher({ deliver, log: (event, fields) => logs.push({ event, fields }) })
    noteChannelConversation({ sessionId: 'session-rabbit', conversationKey: 'hash-1' })
    // 重置：改名 + 新建。旧那只的会话 id 不变，必须由重置方清账。
    forgetChannelConversationsForSession('session-rabbit')
    await watcher.onFeedEvent({ type: 'message', data: { sessionId: 'session-rabbit', item: { kind: 'bot', seq: 30, text: '旧副本收尾' } } })
    expect(deliver).not.toHaveBeenCalled()
    expect(logs[0]).toMatchObject({ event: 'bypass.channel-late-reply-skipped', fields: { reason: 'no-session' } })
  })

  it('清一只不影响另一只（同一进程里其它角色的登记照旧）', async () => {
    const deliver = vi.fn(async (_event: { conversationKey: string }) => ({ state: 'delivered' }))
    const watcher = createLateReplyWatcher({ deliver })
    noteChannelConversation({ sessionId: 'session-a', conversationKey: 'hash-a' })
    noteChannelConversation({ sessionId: 'session-b', conversationKey: 'hash-b' })
    forgetChannelConversationsForSession('session-a')
    await watcher.onFeedEvent({ type: 'message', data: { sessionId: 'session-b', item: { kind: 'bot', seq: 31, text: '正常' } } })
    expect(deliver).toHaveBeenCalledOnce()
    expect(deliver.mock.calls[0]?.[0]).toMatchObject({ conversationKey: 'hash-b' })
  })
})
