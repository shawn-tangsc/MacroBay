import { beforeEach, describe, expect, it, vi } from 'vitest'

import { createChannelLateReplyDelivery } from '../../../ai/agent-platform/channels/channelLateReply'
import { createAskBot, registerAskBotWorkflow, resetAskBotWorkflowsForTest } from '@platform/ai/agent/frameworks/dsh/bypassEmbedAskBot'
import {
  asAskBotDeliveryPart,
  askBotSinkFromDelivery,
  inspectDeliveryText,
  withAskOrigin,
  captureOriginAtInvoke,
  deliverAskBotResult,
  askBotOriginFor,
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

describe('origin 要带发起会话的 sessionId（2026-12-10 23:40 真机）', () => {
  it('频道回合登记了 sessionId → origin 里就有；只交 dispatchId 时工作流每一单都回 caller-context-missing', () => {
    beginChannelTurn({ dispatchId: 'dispatch-s', conversationKey: 'hash-s', sessionId: 'session-chief-1', now: 0 })
    rememberAskBotOrigin('r-session')
    // 工作流拿的就是这一份；缺 sessionId 时 postWorkflow 的入口闸会在第一个 ask 之前就 return。
    expect(askBotOriginFor('r-session')).toMatchObject({
      dispatchId: 'dispatch-s',
      conversationKey: 'hash-s',
      sessionId: 'session-chief-1'
    })
  })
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
    expect(sink.mock.calls[0]?.[0]).toEqual({ conversationKey: 'hash-a', text: '帖子正文', turnId: 'askbot:r-1:deliverable', part: 'deliverable' })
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

describe('整链：workflow 派活 → 结果经频道出口直投', () => {
  it('origin 在 invoke 那一刻记下；workflow 投出成稿时，落在那条聊天、键带 part', async () => {
    const sink = vi.fn(async (_event: { conversationKey: string; text: string; turnId: string }) => ({ state: 'delivered' }))
    setAskBotAsyncDeliverySink(sink)
    beginChannelTurn({ dispatchId: 'dispatch-a', conversationKey: 'hash-a', now: 0 })
    const askBot = createAskBot({
      roles: () => [{ roleId: 'dog', name: '戌狗' }],
      rosterMap: () => ({ dog: 'bot-dog' }),
      botExists: () => true,
      // workflow 里先问一句、再投出去：这两步都要能在「祖师爷那一轮已经结束」之后跑通。
      workflows: {
        get: (name) => (name === 'plain'
          ? async (context) => {
            const text = await context.ask('写一篇')
            await context.deliver(text)
          }
          : undefined),
        names: () => ['plain']
      },
      invoke: captureOriginAtInvoke(async () => ({ ok: true as const, text: '帖子正文' })),
      callerContext: () => ({ sessionId: 'session-chief', dispatchId: 'dispatch-a' }),
      deliverAsync: async (input) => {
        const part = asAskBotDeliveryPart(input.part)
        if (part === null) return { ok: false, code: 'part-not-allowed' }
        const result = await deliverAskBotResult({ requestKey: input.requestKey, text: input.text, part })
        return result === 'delivered' || result === 'duplicate' ? { ok: true } : { ok: false, code: result }
      },
      record: () => undefined
    })
    const outcome = await withAskOrigin(askBot).ask({ botName: '戌狗', goal: '写一篇', workflow: 'plain', requestKey: 'r-9' })
    // 受理即返回：祖师爷拿到的只是「已经安排」，成稿由 workflow 自己投。
    expect(outcome).toMatchObject({ ok: true, accepted: true })
    // 祖师爷那一轮已经结束（真实处境：结果晚到）
    endChannelTurn('dispatch-a')
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(sink).toHaveBeenCalledOnce()
    expect(sink.mock.calls[0]?.[0]).toMatchObject({ conversationKey: 'hash-a', text: '帖子正文', turnId: 'askbot:r-9:deliverable' })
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

describe('成稿与失败句是两条消息（署名已并进成稿）', () => {
  it('同一 requestKey 的成稿、失败句各投一条，键各自带 part', async () => {
    const seen: Array<{ turnId: string }> = []
    setAskBotAsyncDeliverySink((event) => { seen.push(event); return Promise.resolve({ state: 'delivered' }) })
    beginChannelTurn({ dispatchId: 'dispatch-a', conversationKey: 'hash-a', now: 0 })
    rememberAskBotOrigin('r-20')
    expect(await deliverAskBotResult({ requestKey: 'r-20', text: '成稿' })).toBe('delivered')
    expect(await deliverAskBotResult({ requestKey: 'r-20', text: '失败了，卡在发送', part: 'failure' })).toBe('delivered')
    expect(seen.map((event) => event.turnId)).toEqual([
      'askbot:r-20:deliverable',
      'askbot:r-20:failure'
    ])
    // 失败句是事件不是稿件：同一单连续两次失败、文案一样，也必须再发一条（2026-12-12 用户要求）。
    expect(await deliverAskBotResult({ requestKey: 'r-20', text: '失败了，卡在发送', part: 'failure' })).toBe('delivered')
    expect(seen).toHaveLength(3)
    // 成稿仍是一条：同一 part 再来一次是 duplicate（不许两份稿）。
    expect(await deliverAskBotResult({ requestKey: 'r-20', text: '成稿' })).toBe('duplicate')
  })
})

describe('没有 origin 的调用（内部批量发帖那种）', () => {
  it('一条都不投，且不许猜「最近用过的那条聊天」', async () => {
    const logs: Array<{ event: string; fields?: Record<string, unknown> }> = []
    const sink = vi.fn(async (_event: { conversationKey: string }) => ({ state: 'delivered' }))
    setAskBotAsyncDeliverySink(sink)
    // 先有一单读者当面的：它投出去了，聊天因此「最近出现过」。
    beginChannelTurn({ dispatchId: 'dispatch-a', conversationKey: 'hash-a', now: 0 })
    rememberAskBotOrigin('reader-1')
    await deliverAskBotResult({ requestKey: 'reader-1', text: '成稿' })
    endChannelTurn('dispatch-a')
    expect(sink).toHaveBeenCalledOnce()
    // 再来一条内部批量动作：没有在飞回合 = 没有 origin。
    const result = await deliverAskBotResult({
      requestKey: 'batch-1',
      text: '批量发帖的正文',
      log: (event, fields) => logs.push({ event, fields })
    })
    expect(result).toBe('origin-null')
    // 关键：仍然只有一条（不许因为刚才投过 hash-a 就把它当默认聊天）。
    expect(sink).toHaveBeenCalledOnce()
    expect(logs[0]).toMatchObject({ event: 'ask-bot-async-skipped', fields: { reason: 'origin-null' } })
  })
})

describe('投出去之前只看一眼（不拦、不改）', () => {
  it('成稿带 ** / ## / --- 会被记下来，但正文一个字节不改', async () => {
    const logs: Array<{ event: string; fields?: Record<string, unknown> }> = []
    const seen: string[] = []
    setAskBotAsyncDeliverySink((event) => { seen.push(event.text); return Promise.resolve({ state: 'delivered' }) })
    beginChannelTurn({ dispatchId: 'dispatch-a', conversationKey: 'hash-a', now: 0 })
    rememberAskBotOrigin('r-md')
    await deliverAskBotResult({
      requestKey: 'r-md',
      text: '**要点**\n---\n正文',
      log: (event, fields) => logs.push({ event, fields })
    })
    // 原样投出去：判断只进日志，不许在这里裁剪。
    expect(seen).toEqual(['**要点**\n---\n正文'])
    const record = logs.find((entry) => entry.event === 'ask-bot-async-delivered')
    expect(record?.fields).toMatchObject({ part: 'deliverable', markdown: true })
  })

  it('署名并进成稿后仍只看 markdown，另数署名行数（写帖角色自己再写一行时可查）', () => {
    expect(inspectDeliveryText('**要点**\n---\n正文')).toMatchObject({ markdown: true })
    expect(inspectDeliveryText('正文\n\n—— 子鼠')).toEqual({ markdown: false, signatureLines: 1 })
    // 写帖角色自己又写了一行署名：真机上会看到两行，这里数得出来（只观察，不改正文）。
    expect(inspectDeliveryText('正文\n\n—— 巳蛇\n\n—— 巳蛇')).toMatchObject({ signatureLines: 2 })
  })
})

describe('part 是闭集：两种已知档，其余一律拒', () => {
  it('deliverable / failure 通过；byline / signature 这种旧名字不再认', () => {
    expect(asAskBotDeliveryPart('deliverable')).toBe('deliverable')
    expect(asAskBotDeliveryPart('failure')).toBe('failure')
    // 署名并进成稿后这两档不存在了；再传就是写错，不许静默并进 deliverable（会顶掉去重键）。
    expect(asAskBotDeliveryPart('byline')).toBeNull()
    expect(asAskBotDeliveryPart('signature')).toBeNull()
    expect(asAskBotDeliveryPart('')).toBeNull()
  })

  it('产品给的 source 原样带到投递事件里（记录里 source_type/source_id 才有值）', async () => {
    const seen: Array<{ source?: { sourceType: string; sourceId: string } }> = []
    setAskBotAsyncDeliverySink((event) => { seen.push(event); return Promise.resolve({ state: 'delivered' }) })
    beginChannelTurn({ dispatchId: 'dispatch-a', conversationKey: 'hash-a', now: 0 })
    rememberAskBotOrigin('r-src')
    await deliverAskBotResult({
      requestKey: 'r-src',
      text: '成稿\n\n—— 巳蛇',
      source: { sourceType: 'agent-notify', sourceId: 'r-src' }
    })
    expect(seen[0]?.source).toEqual({ sourceType: 'agent-notify', sourceId: 'r-src' })
  })
})
