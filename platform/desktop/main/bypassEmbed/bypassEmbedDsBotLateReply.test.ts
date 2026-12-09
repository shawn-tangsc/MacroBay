import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
  channelSessionCount,
  createLateReplyWatcher,
  forgetAllChannelConversations,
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
