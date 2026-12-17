import { beforeEach, describe, expect, it, vi } from 'vitest'

import { ChannelInboundExecutionCoordinator as RealChannelInboundExecutionCoordinator } from './ChannelInboundExecutionCoordinator'
import { beginChannelTurn, currentChannelTurnMaterial, endChannelTurn, forgetInFlightChannelTurns, inFlightChannelTurnCount, soleInFlightChannelTurn } from './currentChannelTurn'

/**
 * 通道现在只从 DSH 应答源拿答案。这组老用例原本通过 `runtime.sendMessage` 驱动协调器，
 * 测试里用一层适配把旧运行时 mock 包成应答源，生产代码不再保留本地 agent 兜底。
 */
class ChannelInboundExecutionCoordinator extends RealChannelInboundExecutionCoordinator {
  constructor(deps: Omit<ConstructorParameters<typeof RealChannelInboundExecutionCoordinator>[0], 'answerSource'> & {
    answerSource?: ConstructorParameters<typeof RealChannelInboundExecutionCoordinator>[0]['answerSource']
    runtime?: unknown
  }) {
    const { runtime, ...rest } = deps
    super({
      ...rest,
      answerSource: deps.answerSource ?? answerSourceFromRuntime(runtime as {
        sendMessage: (request: { agentId: string; sessionId: string; text: string; displayText?: string; runId: string }) => Promise<unknown>
      })
    })
  }
}

function answerSourceFromRuntime(runtime: {
  sendMessage: (request: { agentId: string; sessionId: string; text: string; displayText?: string; runId: string }) => Promise<unknown>
}) {
  return {
    plan: () => ({ conversationKey: 'hash-a', execAllowed: false }),
    answer: async ({ text, displayText, requestId }: { text: string; displayText?: string; requestId: string }) => {
      try {
        const result = await runtime.sendMessage({
          agentId: 'agent-a', sessionId: 'session-a', text,
          ...(displayText === undefined ? {} : { displayText }), runId: requestId
        }) as { assistantMessage?: { data?: { parts?: Array<{ type?: string; text?: string }> } } }
        const parts = result?.assistantMessage?.data?.parts ?? []
        const answer = parts.flatMap((part) =>
          part?.type === 'text' && typeof part.text === 'string' ? [part.text] : []
        ).join('\n')
        return { ok: true as const, text: answer }
      } catch (error) {
        return { ok: false as const, kind: 'send-failed' as const, detail: error instanceof Error ? error.message : String(error) }
      }
    }
  }
}

describe('ChannelInboundExecutionCoordinator', () => {
  const claim = { workItemId: 'work-a', receiptId: 'receipt-a', channelId: 'channel-a', dispatchId: 'dispatch-a', generation: 1, leaseToken: 'lease-a', leaseExpiresAt: '2026-07-19T01:00:00.000Z' }

  it('does not run an Agent without an exact admitted execution owner', async () => {
    const runtime = { sendMessage: vi.fn() }
    const coordinator = new ChannelInboundExecutionCoordinator({
      inbound: { admitDispatch: () => null } as never, delivery: {} as never, cipher: {} as never, runtime: runtime as never
    })
    await expect(coordinator.execute(claim)).resolves.toBe('deferred')
    expect(runtime.sendMessage).not.toHaveBeenCalled()
  })

  it('sends a localized failure notice when the Agent rejects', async () => {
    const inbound = {
      admitDispatch: vi.fn(() => ({ ...claim, conversationId: 'conversation-a', ciphertext: new TextEncoder().encode('{"text":"hello"}'), keyRef: 'ref', keyRevision: 1 })),
      getConversationBinding: vi.fn(() => ({ agentId: 'agent-a', sessionId: 'session-a', conversationHash: 'hash-a' })),
      finalizeDispatch: vi.fn(() => true),
      renewDispatchLease: vi.fn((value) => value)
    }
    const delivery = { deliverStreamFinal: vi.fn(async () => ({ status: 'delivered' })) }
    const coordinator = new ChannelInboundExecutionCoordinator({
      inbound: inbound as never, delivery: delivery as never,
      cipher: { decrypt: async (input: { ciphertext: Uint8Array }) => input.ciphertext } as never,
      runtime: { sendMessage: vi.fn(async () => { throw new Error('provider down') }) } as never,
      failureText: () => '处理失败，请稍后重试。'
    })
    await expect(coordinator.execute(claim)).resolves.toBe('failed')
    expect(delivery.deliverStreamFinal).toHaveBeenCalledWith(expect.objectContaining({ text: '处理失败，请稍后重试。' }), ['处理失败，请稍后重试。'])
  })


  it('records the real failure reason and names it to the reader', async () => {
    const runs = { get: vi.fn(() => null), fail: vi.fn(), start: vi.fn(() => true) }
    const failureText = vi.fn(() => '这个对话绑的会话还属上一个助手，下一条消息会自动换过来。')
    const inbound = {
      admitDispatch: vi.fn(() => ({ ...claim, conversationId: 'conversation-a', ciphertext: new TextEncoder().encode('{"text":"hi"}'), keyRef: 'ref', keyRevision: 1 })),
      getConversationBinding: vi.fn(() => ({ agentId: 'agent-a', sessionId: 'session-a', conversationHash: 'hash-a' })),
      finalizeDispatch: vi.fn(() => true),
      renewDispatchLease: vi.fn((value) => value),
      dispatchConversationId: vi.fn(() => 'conversation-a')
    }
    const delivery = { deliverStreamFinal: vi.fn(async () => ({ status: 'delivered' })) }
    const coordinator = new ChannelInboundExecutionCoordinator({
      inbound: inbound as never, delivery: delivery as never,
      cipher: { decrypt: async (input: { ciphertext: Uint8Array }) => input.ciphertext } as never,
      runtime: { sendMessage: vi.fn(async () => { throw new Error('Session "s" does not belong to agent "agent-a".') }) } as never,
      runs: runs as never,
      failureText
    })

    await expect(coordinator.execute(claim)).resolves.toBe('failed')

    // 原因进台账（闭集码 + 脱敏说明），不再是只有 status。
    expect(runs.fail).toHaveBeenCalledWith('dispatch-a', 'failed', expect.any(Date), {
      code: 'dispatch-dsbot-send-failed',
      detail: 'Session "s" does not belong to agent "agent-a".'
    })
    // 回给读者的话按原因给，不是套话。
    expect(failureText).toHaveBeenCalledWith('run-failed', 'dispatch-dsbot-send-failed')
    expect(delivery.deliverStreamFinal).toHaveBeenCalledWith(
      expect.objectContaining({ text: '这个对话绑的会话还属上一个助手，下一条消息会自动换过来。' }),
      ['这个对话绑的会话还属上一个助手，下一条消息会自动换过来。']
    )
  })

  it('runs two dispatches for one conversation one after another, never at the same time', async () => {
    let inFlight = 0
    let maxInFlight = 0
    let sendCalls = 0
    // 用对象装闸门：闭包里赋值时，TypeScript 不会把它收窄成 null。
    const sendGate: { release: (() => void) | null } = { release: null }
    const runs = { get: vi.fn(() => null), start: vi.fn(() => true), complete: vi.fn(), markResult: vi.fn() }
    const inbound = {
      admitDispatch: vi.fn(() => ({ ...claim, conversationId: 'conversation-a', ciphertext: new TextEncoder().encode('{"text":"hi"}'), keyRef: 'ref', keyRevision: 1 })),
      getConversationBinding: vi.fn(() => ({ agentId: 'agent-a', sessionId: 'session-a', conversationHash: 'hash-a' })),
      finalizeDispatch: vi.fn(() => true),
      renewDispatchLease: vi.fn((value) => value),
      dispatchConversationId: vi.fn(() => 'conversation-a')
    }
    const delivery = { deliverStreamFinal: vi.fn(async () => ({ status: 'delivered' })) }
    const coordinator = new ChannelInboundExecutionCoordinator({
      inbound: inbound as never, delivery: delivery as never,
      cipher: {
        decrypt: async (input: { ciphertext: Uint8Array }) => input.ciphertext,
        encrypt: async () => ({ ciphertext: new Uint8Array([1]), keyRef: 'ref', keyRevision: 1 })
      } as never,
      runtime: {
        sendMessage: vi.fn(async () => {
          sendCalls += 1
          inFlight += 1
          maxInFlight = Math.max(maxInFlight, inFlight)
          // 第一次发出去之后挂在这里：串行要是坏了，第二次会**立刻**进来把 inFlight 顶到 2，
          // 于是下面那条 `sendCalls === 1` 先红。旧写法用 10ms 睡眠来制造这个「同时」，
          // 现在「同时」由闸门构造，不依赖机器快慢。
          if (sendCalls === 1) await new Promise<void>((resolve) => { sendGate.release = resolve })
          inFlight -= 1
          return { assistantMessage: { data: { parts: [{ type: 'text', text: 'ok' }] } }, state: {} }
        })
      } as never,
      runs: runs as never
    })

    const first = coordinator.execute({ ...claim, dispatchId: 'dispatch-1' })
    const second = coordinator.execute({ ...claim, dispatchId: 'dispatch-2' })

    // 有界冲刷：只推进微任务，把「第二次尝试入队」这件事推到必然发生的那一步。
    for (let turn = 0; turn < 20; turn += 1) await Promise.resolve()
    // 串行成立时第二次还堵在队列里：只发出过一次，且当前只有一次在飞。
    expect(sendCalls).toBe(1)
    expect(inFlight).toBe(1)

    sendGate.release?.()
    await expect(Promise.all([first, second])).resolves.toEqual(['completed', 'completed'])
    expect(maxInFlight).toBe(1)
  })

  it('marks a recovered started run interrupted instead of calling the Agent twice', async () => {
    const runtime = { sendMessage: vi.fn() }
    const runs = { get: vi.fn(() => ({ status: 'started' as const })), fail: vi.fn() }
    const inbound = {
      admitDispatch: vi.fn(() => ({ ...claim, conversationId: 'conversation-a', ciphertext: new Uint8Array(), keyRef: 'ref', keyRevision: 1 })),
      getConversationBinding: vi.fn(() => ({ agentId: 'agent-a', sessionId: 'session-a', conversationHash: 'hash-a' })),
      finalizeDispatch: vi.fn(() => true),
      renewDispatchLease: vi.fn((value) => value)
    }
    const coordinator = new ChannelInboundExecutionCoordinator({
      inbound: inbound as never, delivery: {} as never, cipher: {} as never, runtime: runtime as never, runs: runs as never
    })
    await expect(coordinator.execute(claim)).resolves.toBe('failed')
    expect(runtime.sendMessage).not.toHaveBeenCalled()
    expect(runs.fail).toHaveBeenCalledWith('dispatch-a', 'interrupted', expect.any(Date))
  })

  it('redelivers a stored result without rerunning the Agent after completion', async () => {
    const runtime = { sendMessage: vi.fn() }
    const runs = {
      get: vi.fn(() => ({ status: 'completed' as const })),
      getResult: vi.fn(() => ({ textCiphertext: new Uint8Array([1]), textKeyRef: 'ref', textKeyRevision: 1, status: 'pending' as const })),
      markResult: vi.fn()
    }
    const delivery = { deliverStreamFinal: vi.fn(async () => ({ status: 'delivered' })) }
    const inbound = {
      admitDispatch: vi.fn(() => ({ ...claim, conversationId: 'conversation-a', ciphertext: new Uint8Array(), keyRef: 'ref', keyRevision: 1 })),
      getConversationBinding: vi.fn(() => ({ agentId: 'agent-a', sessionId: 'session-a', conversationHash: 'hash-a' })),
      finalizeDispatch: vi.fn(() => true),
      renewDispatchLease: vi.fn((value) => value)
    }
    const coordinator = new ChannelInboundExecutionCoordinator({
      inbound: inbound as never, delivery: delivery as never,
      cipher: { decrypt: async () => new TextEncoder().encode('stored reply') } as never,
      runtime: runtime as never, runs: runs as never
    })
    await expect(coordinator.execute(claim)).resolves.toBe('completed')
    expect(runtime.sendMessage).not.toHaveBeenCalled()
    expect(delivery.deliverStreamFinal).toHaveBeenCalledWith(expect.objectContaining({ text: 'stored reply' }), ['stored reply'])
    expect(runs.markResult).toHaveBeenCalledWith('dispatch-a', 'delivered', expect.any(Date))
  })

  it('takes a provider-invisible initial claim before entering the same coordinator gate', async () => {
    const inbound = { takeInitialExecutionClaim: vi.fn(() => null) }
    const runtime = { sendMessage: vi.fn() }
    const coordinator = new ChannelInboundExecutionCoordinator({ inbound: {} as never, delivery: {} as never, cipher: {} as never, runtime: runtime as never })
    await expect(coordinator.executeInitial(inbound as never, 'dispatch-a')).resolves.toBe('deferred')
    expect(inbound.takeInitialExecutionClaim).toHaveBeenCalledWith('dispatch-a')
    expect(runtime.sendMessage).not.toHaveBeenCalled()
  })

  it('admits once, sends one final reply through Delivery, then finalizes the same owner', async () => {
    const inbound = {
      admitDispatch: vi.fn(() => ({ ...claim, conversationId: 'conversation-a', ciphertext: new TextEncoder().encode('{"text":"hello"}'), keyRef: 'ref', keyRevision: 1 })),
      getConversationBinding: vi.fn(() => ({ agentId: 'agent-a', sessionId: 'session-a', conversationHash: 'hash-a' })), finalizeDispatch: vi.fn(() => true),
      renewDispatchLease: vi.fn((value) => value)
    }
    const delivery = { deliverStreamFinal: vi.fn(async () => ({ status: 'delivered' })) }
    const runtime = { sendMessage: vi.fn(async () => ({ assistantMessage: { data: { parts: [{ type: 'text', text: 'final reply' }] } } })) }
    const coordinator = new ChannelInboundExecutionCoordinator({ inbound: inbound as never, delivery: delivery as never, cipher: { decrypt: async (input: { ciphertext: Uint8Array }) => input.ciphertext } as never, runtime: runtime as never })
    await expect(coordinator.execute(claim)).resolves.toBe('completed')
    expect(runtime.sendMessage).toHaveBeenCalledWith({ agentId: 'agent-a', sessionId: 'session-a', text: 'hello', runId: 'dispatch-a' })
    expect(delivery.deliverStreamFinal).toHaveBeenCalledWith(expect.objectContaining({ executionClaim: claim, source: 'inbound-reply', sourceId: 'dispatch-a' }), ['final reply'])
    expect(inbound.finalizeDispatch).toHaveBeenCalledWith(claim, 'completed', expect.any(Date))
  })

  it('does not deliver or finalize when a lease renewal is fenced during a long runtime', async () => {
    let tick: (() => void) | undefined
    let resolveRuntime: ((value: any) => void) | undefined
    const runtime = { sendMessage: vi.fn(() => new Promise((resolve) => { resolveRuntime = resolve })) }
    const inbound = {
      admitDispatch: vi.fn(() => ({ ...claim, conversationId: 'conversation-a', ciphertext: new TextEncoder().encode('{"text":"hello"}'), keyRef: 'ref', keyRevision: 1 })),
      getConversationBinding: vi.fn(() => ({ agentId: 'agent-a', sessionId: 'session-a', conversationHash: 'hash-a' })),
      renewDispatchLease: vi.fn(() => null), finalizeDispatch: vi.fn(() => true)
    }
    const delivery = { deliverStreamFinal: vi.fn() }
    const coordinator = new ChannelInboundExecutionCoordinator({
      inbound: inbound as never, delivery: delivery as never, cipher: { decrypt: async (input: { ciphertext: Uint8Array }) => input.ciphertext } as never,
      runtime: runtime as never, setInterval: (callback) => { tick = callback; return 1 as never }, clearInterval: () => {}
    })
    const pending = coordinator.execute(claim)
    await vi.waitFor(() => expect(resolveRuntime).toBeTypeOf('function'))
    tick?.()
    resolveRuntime?.({ assistantMessage: { data: { parts: [{ type: 'text', text: 'final' }] } } })
    await expect(pending).resolves.toBe('deferred')
    expect(delivery.deliverStreamFinal).not.toHaveBeenCalled()
    expect(inbound.finalizeDispatch).not.toHaveBeenCalled()
  })

  it('fails closed when lease renewal throws during a long runtime', async () => {
    let tick: (() => void) | undefined
    let resolveRuntime: ((value: any) => void) | undefined
    const inbound = {
      admitDispatch: vi.fn(() => ({ ...claim, conversationId: 'conversation-a', ciphertext: new TextEncoder().encode('{"text":"hello"}'), keyRef: 'ref', keyRevision: 1 })),
      getConversationBinding: vi.fn(() => ({ agentId: 'agent-a', sessionId: 'session-a', conversationHash: 'hash-a' })),
      renewDispatchLease: vi.fn(() => { throw new Error('sqlite busy') }), finalizeDispatch: vi.fn(() => true)
    }
    const delivery = { deliverStreamFinal: vi.fn() }
    const coordinator = new ChannelInboundExecutionCoordinator({
      inbound: inbound as never, delivery: delivery as never, cipher: { decrypt: async (input: { ciphertext: Uint8Array }) => input.ciphertext } as never,
      runtime: { sendMessage: vi.fn(() => new Promise((resolve) => { resolveRuntime = resolve })) } as never,
      setInterval: (callback) => { tick = callback; return 1 as never }, clearInterval: () => {}
    })
    const pending = coordinator.execute(claim)
    await vi.waitFor(() => expect(resolveRuntime).toBeTypeOf('function'))
    tick?.()
    resolveRuntime?.({ assistantMessage: { data: { parts: [{ type: 'text', text: 'final' }] } } })
    await expect(pending).resolves.toBe('deferred')
    expect(delivery.deliverStreamFinal).not.toHaveBeenCalled()
    expect(inbound.finalizeDispatch).not.toHaveBeenCalled()
  })

  it('uses a renewed owner for a long runtime before its single final delivery', async () => {
    let tick: (() => void) | undefined
    const renewed = { ...claim, leaseExpiresAt: '2026-07-19T01:01:00.000Z' }
    const inbound = {
      admitDispatch: vi.fn(() => ({ ...claim, conversationId: 'conversation-a', ciphertext: new TextEncoder().encode('{"text":"hello"}'), keyRef: 'ref', keyRevision: 1 })),
      getConversationBinding: vi.fn(() => ({ agentId: 'agent-a', sessionId: 'session-a', conversationHash: 'hash-a' })),
      renewDispatchLease: vi.fn(() => renewed), finalizeDispatch: vi.fn(() => true)
    }
    const delivery = { deliverStreamFinal: vi.fn(async () => ({ status: 'delivered' })) }
    let resolveRuntime: ((value: any) => void) | undefined
    const coordinator = new ChannelInboundExecutionCoordinator({
      inbound: inbound as never, delivery: delivery as never, cipher: { decrypt: async (input: { ciphertext: Uint8Array }) => input.ciphertext } as never,
      runtime: { sendMessage: vi.fn(() => new Promise((resolve) => { resolveRuntime = resolve })) } as never,
      setInterval: (callback) => { tick = callback; return 1 as never }, clearInterval: () => {}
    })
    const pending = coordinator.execute(claim)
    await vi.waitFor(() => expect(resolveRuntime).toBeTypeOf('function'))
    tick?.()
    resolveRuntime?.({ assistantMessage: { data: { parts: [{ type: 'text', text: 'final' }] } } })
    await expect(pending).resolves.toBe('completed')
    expect(delivery.deliverStreamFinal).toHaveBeenCalledWith(expect.objectContaining({ executionClaim: renewed }), ['final'])
    expect(inbound.finalizeDispatch).toHaveBeenCalledWith(renewed, 'completed', expect.any(Date))
  })
  it('gives the assistant a real turn when the message is an image without text', async () => {
    // 现状（0.4.5 缺陷）：只带图、没有配文的入站消息，coordinator 只取 `payload.text ?? ''`，
    // 附件整段丢掉 → 助手收到**空回合**，聊天里看起来跟「消息根本没收到」一模一样。
    const payload = {
      providerMessageKey: 'm-1',
      providerUserKey: 'u-1',
      text: null,
      attachments: [{ kind: 'image', stableRef: 'qq:file:stable-1', name: null, mimeType: 'image/png', sizeBytes: 1024 }]
    }
    const turns: Array<{ text: string; displayText?: string }> = []
    const inbound = {
      admitDispatch: vi.fn(() => ({ ...claim, conversationId: 'conversation-a', ciphertext: new TextEncoder().encode(JSON.stringify(payload)), keyRef: 'ref', keyRevision: 1 })),
      getConversationBinding: vi.fn(() => ({ agentId: 'agent-a', sessionId: 'session-a', conversationHash: 'hash-a' })),
      finalizeDispatch: vi.fn(() => true),
      renewDispatchLease: vi.fn((value) => value),
      dispatchConversationId: vi.fn(() => 'conversation-a')
    }
    const runs = { get: vi.fn(() => null), start: vi.fn(() => true), complete: vi.fn(), markResult: vi.fn() }
    const coordinator = new ChannelInboundExecutionCoordinator({
      inbound: inbound as never,
      delivery: { deliverStreamFinal: vi.fn(async () => ({ status: 'delivered' })) } as never,
      cipher: {
        decrypt: async (input: { ciphertext: Uint8Array }) => input.ciphertext,
        encrypt: async () => ({ ciphertext: new Uint8Array([1]), keyRef: 'ref', keyRevision: 1 })
      } as never,
      runtime: {
        sendMessage: vi.fn(async (request: { text: string; displayText?: string }) => {
          turns.push(request)
          return { assistantMessage: { data: { parts: [{ type: 'text', text: '收到这张图片了。' }] } }, state: {} }
        })
      } as never,
      attachmentsOnlyTurn: (attachments: readonly { kind: string; mimeType: string; stableRef: string }[]) => ({
        displayText: '收到 1 张图片，没有文字。',
        text: `收到 1 张图片，没有文字。\n[attachments]\n${attachments.map((attachment) => `${attachment.mimeType} · ${attachment.stableRef}`).join('\n')}\n\nDo not describe or guess what the picture shows.`
      }),
      runs: runs as never
    })

    await expect(coordinator.execute(claim)).resolves.toBe('completed')

    // 助手侧不是空回合：这一轮有内容，而且带着可引用的稳定引用。
    expect(turns).toHaveLength(1)
    expect(turns[0]?.text.trim().length).toBeGreaterThan(0)
    expect(turns[0]?.text).toContain('qq:file:stable-1')
    // 读者气泡只看到那一句；引用与「不许猜画面」的要求只在模型那一半，不进气泡。
    expect(turns[0]?.displayText).toBe('收到 1 张图片，没有文字。')
    expect(turns[0]?.text).toContain('Do not describe or guess')
  })

  it('leaves a plain text turn and an empty one exactly as they were', async () => {
    const send = async (payload: unknown): Promise<Array<{ text: string; displayText?: string }>> => {
      const turns: Array<{ text: string; displayText?: string }> = []
      const inbound = {
        admitDispatch: vi.fn(() => ({ ...claim, conversationId: 'conversation-a', ciphertext: new TextEncoder().encode(JSON.stringify(payload)), keyRef: 'ref', keyRevision: 1 })),
        getConversationBinding: vi.fn(() => ({ agentId: 'agent-a', sessionId: 'session-a', conversationHash: 'hash-a' })),
        finalizeDispatch: vi.fn(() => true),
        renewDispatchLease: vi.fn((value) => value),
        dispatchConversationId: vi.fn(() => 'conversation-a')
      }
      const coordinator = new ChannelInboundExecutionCoordinator({
        inbound: inbound as never,
        delivery: { deliverStreamFinal: vi.fn(async () => ({ status: 'delivered' })) } as never,
        cipher: {
          decrypt: async (input: { ciphertext: Uint8Array }) => input.ciphertext,
          encrypt: async () => ({ ciphertext: new Uint8Array([1]), keyRef: 'ref', keyRevision: 1 })
        } as never,
        runtime: {
          sendMessage: vi.fn(async (request: { text: string; displayText?: string }) => {
            turns.push({ text: request.text, ...(request.displayText === undefined ? {} : { displayText: request.displayText }) })
            return { assistantMessage: { data: { parts: [{ type: 'text', text: 'ok' }] } }, state: {} }
          })
        } as never,
        attachmentsOnlyTurn: () => ({ displayText: '不该被用到', text: '不该被用到' }),
        runs: { get: vi.fn(() => null), start: vi.fn(() => true), complete: vi.fn(), markResult: vi.fn() } as never
      })
      await coordinator.execute(claim)
      return turns
    }

    // 无配文附件：模型那一轮逐字不变（不追加任何附件说明）。
    await expect(send({ providerMessageKey: 'm-2', providerUserKey: 'u-1', text: '看图', attachments: [] }))
      .resolves.toEqual([{ text: '看图' }])
    // 既没文字也没附件：本来就没有东西可转述，保持原样（不在这一笔里改它）。
    await expect(send({ providerMessageKey: 'm-3', providerUserKey: 'u-1', text: null, attachments: [] })).resolves.toEqual([{ text: '' }])
  })

  it('adds attachment references to the model turn when text and attachments arrive together, keeping the reader bubble text', async () => {
    const payload = {
      providerMessageKey: 'm-img',
      providerUserKey: 'u-1',
      text: '让巳蛇基于目前的戌狗驾驶舱出一个稿子',
      attachments: [{
        kind: 'image',
        stableRef: 'telegram:file:abc',
        name: null,
        mimeType: 'image/jpeg',
        sizeBytes: 1024,
        capture: { state: 'stored', fileRef: 'sha256:abc' }
      }]
    }
    const turns: Array<{ text: string; displayText?: string }> = []
    const inbound = {
      admitDispatch: vi.fn(() => ({ ...claim, conversationId: 'conversation-a', ciphertext: new TextEncoder().encode(JSON.stringify(payload)), keyRef: 'ref', keyRevision: 1 })),
      getConversationBinding: vi.fn(() => ({ agentId: 'agent-a', sessionId: 'session-a', conversationHash: 'hash-a' })),
      finalizeDispatch: vi.fn(() => true),
      renewDispatchLease: vi.fn((value) => value),
      dispatchConversationId: vi.fn(() => 'conversation-a')
    }
    const coordinator = new ChannelInboundExecutionCoordinator({
      inbound: inbound as never,
      delivery: { deliverStreamFinal: vi.fn(async () => ({ status: 'delivered' })) } as never,
      cipher: {
        decrypt: async (input: { ciphertext: Uint8Array }) => input.ciphertext,
        encrypt: async () => ({ ciphertext: new Uint8Array([1]), keyRef: 'ref', keyRevision: 1 })
      } as never,
      runtime: {
        sendMessage: vi.fn(async (request: { text: string; displayText?: string }) => {
          turns.push({ text: request.text, ...(request.displayText === undefined ? {} : { displayText: request.displayText }) })
          return { assistantMessage: { data: { parts: [{ type: 'text', text: 'ok' }] } }, state: {} }
        })
      } as never,
      attachmentsWithTextTurn: (text: string, attachments: readonly { kind: string; mimeType: string; stableRef: string }[]) => ({
        displayText: text,
        text: `${text}\n[attachments]\n${attachments.map((attachment) => `附件：${attachment.kind} ${attachment.mimeType} ref=${attachment.stableRef}（用 mcp__macrobay__read_channel_attachment 按 ref 读）`).join('\n')}`
      }),
      runs: { get: vi.fn(() => null), start: vi.fn(() => true), complete: vi.fn(), markResult: vi.fn() } as never
    })
    await expect(coordinator.execute(claim)).resolves.toBe('completed')
    expect(turns).toHaveLength(1)
    expect(turns[0]?.displayText).toBe('让巳蛇基于目前的戌狗驾驶舱出一个稿子')
    expect(turns[0]?.text).toContain('让巳蛇基于目前的戌狗驾驶舱出一个稿子')
    expect(turns[0]?.text).toContain('ref=telegram:file:abc')
    expect(turns[0]?.text).toContain('mcp__macrobay__read_channel_attachment')
    // 附件引用已登记：读图工具按 ref 能找到 capture/fileRef。
    const { inboundAttachmentRefOf, forgetInboundAttachmentRefsForTest } = await import('./channelAttachmentRefs')
    expect(inboundAttachmentRefOf('telegram:file:abc')?.capture).toEqual({ state: 'stored', fileRef: 'sha256:abc' })
    forgetInboundAttachmentRefsForTest()
  })
})

describe('ChannelInboundExecutionCoordinator · 回复某条推送', () => {
  const claim = { workItemId: 'work-a', receiptId: 'receipt-a', channelId: 'channel-a', dispatchId: 'dispatch-a', generation: 1, leaseToken: 'lease-a', leaseExpiresAt: '2026-07-19T01:00:00.000Z' }

  function setup(payloadText: string, replyContext?: (input: { channelId: string; replyToProviderMessageId: string }) => Promise<{ kind: 'resolved' | 'unresolved'; text: string; lookup: 'push-record' | 'not-recorded' | 'missing' }>) {
    const runtime = { sendMessage: vi.fn(async (_request: { text: string }) => ({ assistantMessage: { data: { parts: [{ type: 'text', text: 'ok' }] } } })) }
    const delivery = { deliverStreamFinal: vi.fn(async () => ({ status: 'delivered' })) }
    const onReplyTarget = vi.fn()
    const inbound = {
      admitDispatch: vi.fn(() => ({ ...claim, conversationId: 'conversation-a', ciphertext: new TextEncoder().encode(payloadText), keyRef: 'ref', keyRevision: 1 })),
      getConversationBinding: vi.fn(() => ({ agentId: 'agent-a', sessionId: 'session-a', conversationHash: 'hash-a' })),
      finalizeDispatch: vi.fn(() => true),
      renewDispatchLease: vi.fn((value) => value),
      dispatchConversationId: vi.fn(() => 'conversation-a')
    }
    const coordinator = new ChannelInboundExecutionCoordinator({
      inbound: inbound as never, delivery: delivery as never,
      cipher: { decrypt: async (input: { ciphertext: Uint8Array }) => input.ciphertext } as never,
      runtime: runtime as never,
      ...(replyContext === undefined ? {} : { replyContext }),
      onReplyTarget
    })
    return { coordinator, runtime, onReplyTarget }
  }

  it('puts the resolved source and its quoted text into the model input, and does not change the route', async () => {
    const { coordinator, runtime, onReplyTarget } = setup(
      '{"text":"这条怎么看？","providerUserKey":"u","providerMessageKey":null,"attachments":[],"replyToProviderMessageId":"450"}',
      async () => ({ kind: 'resolved', text: '[回复上下文] 申猴 · 情报黑市 …', lookup: 'push-record', hasQuotedText: true })
    )
    await expect(coordinator.execute(claim)).resolves.toBe('completed')
    const sent = (runtime.sendMessage.mock.calls[0]?.[0] as { text: string; agentId: string } | undefined)
    expect(sent?.text).toContain('这条怎么看？')
    expect(sent?.text).toContain('申猴 · 情报黑市')
    // 路由不变：仍交给通道绑定的 agent（怎么处理由它判断）。
    expect(sent?.agentId).toBe('agent-a')
    expect(onReplyTarget).toHaveBeenCalledWith({ kind: 'resolved', replyToProviderMessageId: '450', lookup: 'push-record', hasQuotedText: true })
  })

  it('still answers when the source cannot be found, with an “unresolved” note in the input', async () => {
    const { coordinator, runtime, onReplyTarget } = setup(
      '{"text":"这条怎么看？","providerUserKey":"u","providerMessageKey":null,"attachments":[],"replyToProviderMessageId":"999"}',
      async () => ({ kind: 'unresolved', text: '[回复上下文] 查不到来源…', lookup: 'not-recorded', hasQuotedText: true })
    )
    await expect(coordinator.execute(claim)).resolves.toBe('completed')
    expect((runtime.sendMessage.mock.calls[0]?.[0] as { text: string }).text).toContain('查不到来源')
    expect(onReplyTarget).toHaveBeenCalledWith({ kind: 'unresolved', replyToProviderMessageId: '999', lookup: 'not-recorded', hasQuotedText: true })
  })

  it('adds nothing for a plain message that replies to nothing', async () => {
    const { coordinator, runtime, onReplyTarget } = setup('{"text":"普通一句","providerUserKey":"u","providerMessageKey":null,"attachments":[]}')
    await expect(coordinator.execute(claim)).resolves.toBe('completed')
    expect((runtime.sendMessage.mock.calls[0]?.[0] as { text: string }).text).toBe('普通一句')
    // 每次入站都记一条诊断：不是回复也要说一声，否则「为什么没解析」查不出。
    expect(onReplyTarget).toHaveBeenCalledWith({ kind: 'no-reply-to' })
  })
})

describe('ChannelInboundExecutionCoordinator · 外接应答源（旁路 DSH）', () => {
  beforeEach(() => forgetInFlightChannelTurns())
  const claim = { workItemId: 'work-a', receiptId: 'receipt-a', channelId: 'channel-a', dispatchId: 'dispatch-a', generation: 1, leaseToken: 'lease-a', leaseExpiresAt: '2026-07-19T01:00:00.000Z' }

  function setup(answer: (input: { conversationKey: string; text: string; requestId: string; botName?: string; execAllowed: boolean }) => Promise<unknown>, extra: { replyContext?: (...args: never[]) => Promise<unknown>; payloadText?: string } = {}) {
    const runtime = { sendMessage: vi.fn(async () => ({ assistantMessage: { data: { parts: [{ type: 'text', text: '本地回答' }] } } })) }
    const delivery = { deliverStreamFinal: vi.fn(async () => ({ status: 'delivered' })) }
    const runs = { get: vi.fn(() => null), start: vi.fn(() => true), complete: vi.fn(), fail: vi.fn(), markResult: vi.fn() }
    const failureText = vi.fn((_kind: string, reason?: string) => `说明：${reason ?? 'unknown'}`)
    const inbound = {
      admitDispatch: vi.fn(() => ({ ...claim, conversationId: 'conversation-a', ciphertext: new TextEncoder().encode(extra.payloadText ?? '{"text":"你好"}'), keyRef: 'ref', keyRevision: 1 })),
      getConversationBinding: vi.fn(() => ({ agentId: 'agent-a', sessionId: 'session-a', conversationHash: 'hash-a' })),
      finalizeDispatch: vi.fn(() => true),
      renewDispatchLease: vi.fn((value) => value),
      dispatchConversationId: vi.fn(() => 'conversation-a')
    }
    const coordinator = new ChannelInboundExecutionCoordinator({
      inbound: inbound as never,
      delivery: delivery as never,
      cipher: {
        decrypt: async (input: { ciphertext: Uint8Array }) => input.ciphertext,
        encrypt: async () => ({ ciphertext: new Uint8Array([1]), keyRef: 'ref', keyRevision: 1 })
      } as never,
      runtime: runtime as never,
      runs: runs as never,
      failureText,
      ...(extra.replyContext === undefined ? {} : { replyContext: extra.replyContext as never }),
      answerSource: {
        plan: ({ conversationHash }) => ({ conversationKey: conversationHash, botName: '寅虎', execAllowed: false }),
        answer: answer as never
      }
    })
    return { coordinator, runtime, delivery, runs, failureText }
  }

  it('answers through the external source, not the local agent, and delivers on the same inbound path', async () => {
    const { coordinator, runtime, delivery, runs } = setup(async ({ conversationKey, text, requestId, botName, execAllowed }) => {
      expect(conversationKey).toBe('hash-a') // 按聊天派生，不是 channelId
      expect(requestId).toBe('dispatch-a')   // 幂等键 = dispatchId
      expect(botName).toBe('寅虎')
      expect(execAllowed).toBe(false)        // 默认不允许执行
      expect(text).toContain('你好')
      return { ok: true, text: '小道童的回答' }
    })

    await expect(coordinator.execute(claim)).resolves.toBe('completed')

    expect(runtime.sendMessage).not.toHaveBeenCalled()
    expect(runs.complete).toHaveBeenCalled()
    expect(delivery.deliverStreamFinal).toHaveBeenCalledWith(
      expect.objectContaining({ source: 'inbound-reply', sourceId: 'dispatch-a', text: '小道童的回答' }),
      ['小道童的回答']
    )
  })

  it('passes the per-channel exec switch through to the port', async () => {
    const seen: boolean[] = []
    const coordinator = new ChannelInboundExecutionCoordinator({
      inbound: {
        admitDispatch: vi.fn(() => ({ ...claim, conversationId: 'conversation-a', ciphertext: new TextEncoder().encode('{"text":"hi"}'), keyRef: 'ref', keyRevision: 1 })),
        getConversationBinding: vi.fn(() => ({ agentId: 'agent-a', sessionId: 'session-a', conversationHash: 'hash-a' })),
        finalizeDispatch: vi.fn(() => true), renewDispatchLease: vi.fn((value) => value)
      } as never,
      delivery: { deliverStreamFinal: vi.fn(async () => ({ status: 'delivered' })) } as never,
      cipher: { decrypt: async (input: { ciphertext: Uint8Array }) => input.ciphertext, encrypt: async () => ({ ciphertext: new Uint8Array([1]), keyRef: 'ref', keyRevision: 1 }) } as never,
      runtime: { sendMessage: vi.fn() } as never,
      answerSource: {
        plan: ({ conversationHash }) => ({ conversationKey: conversationHash, execAllowed: true }),
        answer: async ({ execAllowed }) => { seen.push(execAllowed); return { ok: true, text: 'ok' } }
      }
    })
    await expect(coordinator.execute(claim)).resolves.toBe('completed')
    expect(seen).toEqual([true])
  })

  it('keeps the five failure kinds apart: distinct reason codes, and each reaches the reader', async () => {
    const kinds = [
      'child-not-running', 'auth-rejected', 'bot-missing', 'timeout', 'send-failed',
      // 安全闸的两条：未配对、未允许执行——各自一个码，读者文案不同。
      'not-allowed', 'tools-unrestricted'
    ] as const
    const seen: string[] = []
    for (const kind of kinds) {
      const { coordinator, delivery, runs, failureText } = setup(async () => ({ ok: false, kind, detail: 'stage' }))
      await expect(coordinator.execute(claim)).resolves.toBe('failed')
      // 落库：原因码进 run 记录（不是一句「失败」）。
      const code = (runs.fail.mock.calls[0] as unknown[] | undefined)?.[3] as { code?: string } | undefined
      expect(code?.code).toBe(`dispatch-dsbot-${kind}`)
      // 对读者：交给同一个 failureText，且原因是这一种（文案不一样）。
      expect(failureText).toHaveBeenCalledWith('run-failed', `dispatch-dsbot-${kind}`)
      expect(delivery.deliverStreamFinal).toHaveBeenCalledWith(
        expect.objectContaining({ text: `说明：dispatch-dsbot-${kind}` }),
        [`说明：dispatch-dsbot-${kind}`]
      )
      seen.push(code!.code!)
    }
    expect(new Set(seen).size).toBe(7)
  })

  it('answer 期间恰好一个在飞回合（ask_bot 据此记住 origin），答完就销账', async () => {
    const seen: unknown[] = []
    const { coordinator } = setup(async () => {
      seen.push(soleInFlightChannelTurn())
      expect(inFlightChannelTurnCount()).toBe(1)
      return { ok: true, text: '答' }
    })
    await expect(coordinator.execute(claim)).resolves.toBe('completed')
    // 工具在**被调用那一刻**读到的就是这一条：哪条聊天、哪次派发。
    expect(seen[0]).toMatchObject({ conversationKey: 'hash-a', dispatchId: 'dispatch-a' })
    expect(soleInFlightChannelTurn()).toBeNull()
  })

  /**
   * 直断用例（2026-12-13，Chief 要）：**引用原文在工具调用那一刻仍然读得到**。
   *
   * 借「第一段提前返回」那条红证只保护端口那个机制；这条保护的是行为本身——谁在哪一步
   * `endChannelTurn` / 清掉 turn material，都会在这里红。真机症状：引用条 `resolved:true`、
   * `hasQuotedText:true`，派给巳蛇却 `material:"missing"`（06:46:38）。
   */
  it('引用条：第一段文字之后、同一轮的工具调用仍读得到素材（含标题）', async () => {
    const material = {
      text: '【中】Auto Industry Slump Gives Defense Sector a Hiring Boost，来源 Binance Square news。',
      title: 'Auto Industry Slump Gives Defense Sector a Hiring Boost',
      sourceAgentName: '申猴 · 舆情分析师',
      sentAt: '2026-12-13T06:40:00.000Z',
      lookup: 'push-record' as const
    }
    const seen: Array<ReturnType<typeof currentChannelTurnMaterial>> = []
    const { coordinator, delivery } = setup(async () => {
      // ① 这一轮先写出一段文字。原实现就是这一刻 `answer()` 返回、协调器随即 endChannelTurn。
      seen.push(currentChannelTurnMaterial())
      // ② 同一轮里再调工具（ask_bot）：handler 在被调用那一刻读素材。
      seen.push(currentChannelTurnMaterial())
      return { ok: true, text: '收到，这条我来办。\n\n正文：这条对关心它的人意味着什么。' }
    }, {
      payloadText: '{"text":"给我出个帖子","replyToProviderMessageId":"1493"}',
      replyContext: async () => ({ kind: 'resolved', text: '[回复上下文] 申猴 · 情报黑市 …', lookup: 'push-record', hasQuotedText: true, material })
    })
    await expect(coordinator.execute(claim)).resolves.toBe('completed')
    // 两处都必须拿到同一份（含标题）：素材不是「第一段之后再取就没了」。
    expect(seen[0]).toMatchObject({ text: material.text, title: material.title })
    expect(seen[1]).toMatchObject({ text: material.text, title: material.title })
    // 读者收到的是整轮（这条只保证素材在；整轮的判据在端口那条用例）。
    expect(delivery.deliverStreamFinal).toHaveBeenCalledWith(
      expect.objectContaining({ text: expect.stringContaining('正文：这条对关心它的人意味着什么。') }),
      expect.any(Array)
    )
    // 答完才销账。
    expect(inFlightChannelTurnCount()).toBe(0)
  })

  it('外接源失败也要销账——不许留一条永远「在飞」的回合', async () => {
    const { coordinator } = setup(async () => ({ ok: false, kind: 'timeout', detail: 'stage' }))
    await expect(coordinator.execute(claim)).resolves.toBe('failed')
    expect(soleInFlightChannelTurn()).toBeNull()
  })

  it('两个聊天同时在飞 → 不给 origin（不猜哪一条）', async () => {
    beginChannelTurn({ dispatchId: 'd1', conversationKey: 'k1', now: 0 })
    beginChannelTurn({ dispatchId: 'd2', conversationKey: 'k2', now: 0 })
    expect(soleInFlightChannelTurn()).toBeNull()
    endChannelTurn('d1')
    expect(soleInFlightChannelTurn()).toMatchObject({ conversationKey: 'k2', dispatchId: 'd2' })
    endChannelTurn('d2')
  })
})

describe('入站不因为「引用查不到」而丢（2026-12-10 真机）', () => {
  const claim = { workItemId: 'work-a', receiptId: 'receipt-a', channelId: 'channel-a', dispatchId: 'dispatch-a', generation: 1, leaseToken: 'lease-a', leaseExpiresAt: '2026-07-19T01:00:00.000Z' }

  function build(input: { replyContext: () => Promise<{ kind: 'resolved' | 'unresolved'; text: string }>; answer: (payload: unknown) => Promise<unknown> }) {
    const runtime = { sendMessage: vi.fn() }
    // 与真实投递一致：空正文按 skipped 收（这正是「读者什么都收不到」的那条路）。
    const delivery = { deliverStreamFinal: vi.fn(async (request: { text: string }) => ({ status: request.text.trim() === '' ? 'skipped' : 'delivered' })) }
    const runs = { get: vi.fn(() => null), start: vi.fn(() => true), complete: vi.fn(), fail: vi.fn(), markResult: vi.fn() }
    const logs: Array<{ event: string; fields?: Record<string, unknown> }> = []
    const coordinator = new ChannelInboundExecutionCoordinator({
      inbound: {
        admitDispatch: vi.fn(() => ({ ...claim, conversationId: 'conversation-a', ciphertext: new TextEncoder().encode('{"text":"在吗"}'), keyRef: 'ref', keyRevision: 1 })),
        getConversationBinding: vi.fn(() => ({ agentId: 'agent-a', sessionId: 'session-a', conversationHash: 'hash-a' })),
        finalizeDispatch: vi.fn(() => true),
        renewDispatchLease: vi.fn((value) => value)
      } as never,
      delivery: delivery as never,
      cipher: { decrypt: async (input: { ciphertext: Uint8Array }) => input.ciphertext, encrypt: async () => ({ ciphertext: new Uint8Array([1]), keyRef: 'ref', keyRevision: 1 }) } as never,
      runtime: runtime as never,
      runs: runs as never,
      failureText: (kind: string, reason?: string) => `说明：${reason ?? kind}`,
      onReplyTarget: () => undefined,
      log: (event, fields) => logs.push({ event, fields }),
      replyContext: input.replyContext as never,
      answerSource: {
        plan: () => ({ conversationKey: 'hash-a', execAllowed: true }),
        answer: input.answer as never
      }
    })
    return { coordinator, runtime, delivery, runs, logs }
  }

  it('引用一条我们查不到的旧消息 → 照常问祖师爷、照常投，只留一行 unresolved 审计', async () => {
    const answer = vi.fn(async () => ({ ok: true, text: '这是回答' }))
    const { coordinator, delivery } = build({
      // 装配层对「查不到来源」就是回 unresolved + 引用原文，不是抛错也不是空。
      replyContext: async () => ({ kind: 'unresolved', text: '<引用原文>旧消息</引用原文>' }),
      answer
    })
    await expect(coordinator.execute(claim)).resolves.toBe('completed')
    expect(answer).toHaveBeenCalledOnce()
    expect(delivery.deliverStreamFinal).toHaveBeenCalledWith(
      expect.objectContaining({ text: '这是回答' }), ['这是回答']
    )
  })

  it('祖师爷成功但一个字都没写 → 留一行 inbound-empty-answer（别只剩 skipped）', async () => {
    const { coordinator, logs } = build({
      replyContext: async () => ({ kind: 'unresolved', text: 'x' }),
      answer: async () => ({ ok: true, text: '   ' })
    })
    await expect(coordinator.execute(claim)).resolves.toBe('failed')
    expect(logs.some((entry) => entry.event === 'channel.inbound-empty-answer')).toBe(true)
  })

  it('没被受理（admit 返回 null）→ 也留一行 deferred，不再静默', async () => {
    const runtime = { sendMessage: vi.fn() }
    const logs: Array<{ event: string }> = []
    const coordinator = new ChannelInboundExecutionCoordinator({
      inbound: { admitDispatch: vi.fn(() => null), getConversationBinding: vi.fn(), finalizeDispatch: vi.fn(), renewDispatchLease: vi.fn() } as never,
      delivery: { deliverStreamFinal: vi.fn() } as never,
      cipher: { decrypt: async () => new Uint8Array(), encrypt: async () => ({ ciphertext: new Uint8Array([1]), keyRef: 'ref', keyRevision: 1 }) } as never,
      runtime: runtime as never,
      log: (event) => logs.push({ event })
    })
    await expect(coordinator.execute(claim)).resolves.toBe('deferred')
    expect(logs).toContainEqual({ event: 'channel.dispatch.deferred' })
  })
})

describe('频道应答接入统一工作记录（2026-12-18）', () => {
  const claim = { workItemId: 'work-a', receiptId: 'receipt-a', channelId: 'channel-a', dispatchId: 'dispatch-a', generation: 1, leaseToken: 'lease-a', leaseExpiresAt: '2026-07-19T01:00:00.000Z' }

  function build(input: { answer: () => Promise<unknown>; failureText?: (kind: string, reason?: string) => string }) {
    const workLog = { begin: vi.fn(), finish: vi.fn(), fail: vi.fn(), stop: vi.fn() }
    const runs = { get: vi.fn(() => null), start: vi.fn(() => true), complete: vi.fn(), fail: vi.fn(), markResult: vi.fn() }
    const delivery = { deliverStreamFinal: vi.fn(async () => ({ status: 'delivered' })) }
    const coordinator = new ChannelInboundExecutionCoordinator({
      inbound: {
        admitDispatch: vi.fn(() => ({ ...claim, conversationId: 'conversation-a', ciphertext: new TextEncoder().encode('{"text":"在吗"}'), keyRef: 'ref', keyRevision: 1 })),
        getConversationBinding: vi.fn(() => ({ agentId: 'agent-a', sessionId: 'session-a', conversationHash: 'hash-a' })),
        finalizeDispatch: vi.fn(() => true),
        renewDispatchLease: vi.fn((value) => value)
      } as never,
      delivery: delivery as never,
      cipher: {
        decrypt: async (input: { ciphertext: Uint8Array }) => input.ciphertext,
        encrypt: async () => ({ ciphertext: new Uint8Array([1]), keyRef: 'ref', keyRevision: 1 })
      } as never,
      runs: runs as never,
      workLog,
      ...(input.failureText === undefined ? {} : { failureText: input.failureText }),
      answerSource: {
        plan: () => ({ conversationKey: 'hash-a', execAllowed: true }),
        answer: input.answer as never
      }
    })
    return { coordinator, workLog, runs }
  }

  it('应答成功：开始一条记录，投递成功后写完成（不是失败/中止）', async () => {
    const { coordinator, workLog } = build({ answer: async () => ({ ok: true, text: '回答' }) })
    await expect(coordinator.execute(claim)).resolves.toBe('completed')
    expect(workLog.begin).toHaveBeenCalledWith('dispatch-a')
    expect(workLog.finish).toHaveBeenCalledWith('dispatch-a')
    expect(workLog.fail).not.toHaveBeenCalled()
    expect(workLog.stop).not.toHaveBeenCalled()
  })

  it('应答超时：终态写失败并带原因码与读者那句原因', async () => {
    const { coordinator, workLog } = build({
      answer: async () => ({ ok: false, kind: 'timeout', detail: 'took too long' }),
      failureText: (_kind, reason) => `超时原因：${reason ?? ''}`
    })
    await expect(coordinator.execute(claim)).resolves.toBe('failed')
    expect(workLog.begin).toHaveBeenCalledWith('dispatch-a')
    expect(workLog.fail).toHaveBeenCalledWith('dispatch-a', 'dispatch-dsbot-timeout', '超时原因：dispatch-dsbot-timeout')
  })

  it('取消/中止：终态写停止，不冒充失败', async () => {
    const { coordinator, workLog } = build({
      answer: async () => {
        const error = new Error('aborted')
        error.name = 'AbortError'
        throw error
      }
    })
    await expect(coordinator.execute(claim)).resolves.toBe('failed')
    expect(workLog.begin).toHaveBeenCalledWith('dispatch-a')
    expect(workLog.stop).toHaveBeenCalledWith('dispatch-a', 'cancelled', undefined)
    expect(workLog.fail).not.toHaveBeenCalled()
  })
})
