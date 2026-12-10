import { beforeEach, describe, expect, it, vi } from 'vitest'

import { createChannelLateReplyDelivery } from '../../../ai/agent-platform/channels/channelLateReply'
import { createAskBot, registerAskBotWorkflow, resetAskBotWorkflowsForTest } from '../bypassEmbed/bypassEmbedAskBot'
import {
  askBotSinkFromDelivery,
  captureOriginAtInvoke,
  deliverAskBotResult,
  forgetAskBotAsyncState,
  rememberAskBotOrigin,
  setAskBotAsyncDeliverySink
} from './askBotAsyncDelivery'
import {
  beginChannelTurn,
  endChannelTurn,
  forgetInFlightChannelTurns
} from '../../../ai/agent-platform/channels/currentChannelTurn'

/**
 * `ask_bot` 异步直投的判据（2026-12-10）：
 * a 40 秒后完成 → 直投一次，落在调用那一刻记下的那条聊天，turnId 是 askbot:<requestKey>
 * b 同一 requestKey 两次完成 → 只投一条，第二次记 duplicate（读者不许收到两份）
 * c origin 为 null（不在频道回合里调用）→ 一条都不投，记 origin-null
 * d 没交 sink（频道装配没跑）→ 不投，记 no-sink；投递抛错 → 撤回「已投」标记，日志留原文
 */
beforeEach(() => {
  forgetAskBotAsyncState()
  forgetInFlightChannelTurns()
})

describe('ask_bot 异步直投', () => {
  it('a 调用时记下 origin，完成时直投回那条聊天，键用 askbot:', async () => {
    const sink = vi.fn(async (_event: { conversationKey: string; text: string; turnId: string }) => ({ status: 'delivered' }))
    setAskBotAsyncDeliverySink(sink)
    beginChannelTurn({ dispatchId: 'dispatch-a', conversationKey: 'hash-a', now: 0 })
    rememberAskBotOrigin('r-1')
    endChannelTurn('dispatch-a') // 祖师爷那一轮已经结束——正是 40 秒后的真实处境
    const result = await deliverAskBotResult({ requestKey: 'r-1', text: '帖子正文' })
    expect(result).toBe('delivered')
    expect(sink).toHaveBeenCalledOnce()
    expect(sink.mock.calls[0]?.[0]).toEqual({ conversationKey: 'hash-a', text: '帖子正文', turnId: 'askbot:r-1' })
  })

  it('b 同一 requestKey 两次完成 → 只投一条，第二次是 duplicate', async () => {
    const logs: string[] = []
    const sink = vi.fn(async (_event: { conversationKey: string; text: string; turnId: string }) => ({ status: 'delivered' }))
    setAskBotAsyncDeliverySink(sink)
    beginChannelTurn({ dispatchId: 'dispatch-a', conversationKey: 'hash-a', now: 0 })
    rememberAskBotOrigin('r-1')
    await deliverAskBotResult({ requestKey: 'r-1', text: '第一份' })
    const second = await deliverAskBotResult({
      requestKey: 'r-1',
      text: '第一份',
      log: (event) => logs.push(event)
    })
    expect(second).toBe('duplicate')
    expect(sink).toHaveBeenCalledOnce()
    expect(logs).toContain('ask-bot-async-skipped')
  })

  it('c origin 为 null（不在频道回合里调）→ 一条都不投，记 origin-null', async () => {
    const logs: Array<{ event: string; fields?: Record<string, unknown> }> = []
    const sink = vi.fn(async (_event: { conversationKey: string; text: string; turnId: string }) => ({ status: 'delivered' }))
    setAskBotAsyncDeliverySink(sink)
    expect(rememberAskBotOrigin('r-2')).toBeNull()
    const result = await deliverAskBotResult({
      requestKey: 'r-2',
      text: '不该发出去',
      log: (event, fields) => logs.push({ event, fields })
    })
    expect(result).toBe('origin-null')
    expect(sink).not.toHaveBeenCalled()
    expect(logs[0]).toMatchObject({ event: 'ask-bot-async-skipped', fields: { reason: 'origin-null' } })
  })

  it('d 两个聊天同时在飞 → 不记 origin（不猜哪一条）', async () => {
    beginChannelTurn({ dispatchId: 'd1', conversationKey: 'k1', now: 0 })
    beginChannelTurn({ dispatchId: 'd2', conversationKey: 'k2', now: 0 })
    expect(rememberAskBotOrigin('r-3')).toBeNull()
    expect(await deliverAskBotResult({ requestKey: 'r-3', text: 'x' })).toBe('origin-null')
  })

  it('d2 投递抛错 → 不吞掉「可重试」，日志留原文', async () => {
    const logs: Array<{ event: string; fields?: Record<string, unknown> }> = []
    setAskBotAsyncDeliverySink(async () => { throw new Error('channel down') })
    beginChannelTurn({ dispatchId: 'dispatch-a', conversationKey: 'hash-a', now: 0 })
    rememberAskBotOrigin('r-4')
    const result = await deliverAskBotResult({
      requestKey: 'r-4',
      text: '正文',
      log: (event, fields) => logs.push({ event, fields })
    })
    expect(result).toBe('no-sink')
    expect(JSON.stringify(logs)).toContain('ask-bot-async-failed')
    expect(JSON.stringify(logs)).toContain('channel down')
  })
})

describe('整链：工具调用 → 40 秒窗口过期 → 异步直投', () => {
  it('origin 在 invoke 那一刻记下；窗口过期后完成，只直投一条到那条聊天', async () => {
    const sink = vi.fn(async (_event: { conversationKey: string; text: string; turnId: string }) => ({ status: 'delivered' }))
    setAskBotAsyncDeliverySink(sink)
    beginChannelTurn({ dispatchId: 'dispatch-a', conversationKey: 'hash-a', now: 0 })
    let release: (value: unknown) => void = () => undefined
    const invoke = vi.fn(() => new Promise<unknown>((resolve) => { release = resolve }))
    const askBot = createAskBot({
      roles: () => [{ roleId: 'dog', name: '戌狗' }],
      rosterMap: () => ({ dog: 'bot-dog' }),
      botExists: () => true,
      invoke: captureOriginAtInvoke(invoke) as never,
      deliverAsync: async (input) => {
        const result = await deliverAskBotResult({ requestKey: input.requestKey, text: input.text })
        return result === 'delivered' ? { ok: true as const } : { ok: false as const, code: result }
      },
      syncWindowMs: 5,
      record: () => undefined
    })
    registerAskBotWorkflow('demo', async (context) => context.goal)
    const outcome = await askBot.ask({ botName: '戌狗', goal: '写一篇', workflow: 'demo', requestKey: 'r-9', callerBotId: 'chief' })
    expect(outcome).toMatchObject({ ok: true, pending: true })
    // 祖师爷那一轮已经结束（真实处境：结果 40 秒后才回来）
    endChannelTurn('dispatch-a')
    release({ ok: true, text: '帖子正文' })
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(sink).toHaveBeenCalledOnce()
    expect(sink.mock.calls[0]?.[0]).toMatchObject({ conversationKey: 'hash-a', text: '帖子正文', turnId: 'askbot:r-9' })
  })
})

describe('直投与「有活跃派发就等」那道闸的关系', () => {
  const conversation = { channelId: 'channel-a', conversationId: 'conversation-a', agentId: 'agent-a' }

  function realDelivery(active: boolean) {
    const delivered = vi.fn(async (_input: unknown) => ({ status: 'delivered' as const, attemptId: 'attempt-1', errorCode: null }))
    const sleeps: number[] = []
    const delivery = createChannelLateReplyDelivery({
      findConversation: () => conversation,
      hasActiveDispatch: () => active,
      deliver: delivered as never,
      activeDispatchWait: { attempts: 2, intervalMs: 1, sleep: async (ms) => { sleeps.push(ms) } }
    })
    return { delivery, delivered, sleeps }
  }

  it('祖师爷回合仍在写（活跃派发）→ 直投照样发出去一次', async () => {
    const { delivery, delivered, sleeps } = realDelivery(true)
    setAskBotAsyncDeliverySink(askBotSinkFromDelivery(delivery))
    beginChannelTurn({ dispatchId: 'dispatch-a', conversationKey: 'hash-a', now: 0 })
    rememberAskBotOrigin('r-10')
    await expect(deliverAskBotResult({ requestKey: 'r-10', text: '帖子正文' })).resolves.toBe('delivered')
    expect(delivered).toHaveBeenCalledOnce()
    expect(sleeps).toEqual([])
  })

  it('对照：同样的活跃派发、不带旁路参数 → 跳过，且如实报 skipped（不许记成已发）', async () => {
    const { delivery, delivered } = realDelivery(true)
    setAskBotAsyncDeliverySink((event) => delivery.deliver(event))
    beginChannelTurn({ dispatchId: 'dispatch-a', conversationKey: 'hash-a', now: 0 })
    rememberAskBotOrigin('r-11')
    await expect(deliverAskBotResult({ requestKey: 'r-11', text: '帖子正文' })).resolves.toBe('skipped')
    expect(delivered).not.toHaveBeenCalled()
  })
})
