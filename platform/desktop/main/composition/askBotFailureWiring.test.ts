import { beforeEach, describe, expect, it, vi } from 'vitest'

import { createAskBotFailureReporter, buildFailurePrompt } from './askBotFailureWiring'
import { askBotSinkFromDelivery, deliverAskBotResult, forgetAskBotAsyncState, rememberAskBotOrigin, setAskBotAsyncDeliverySink } from './askBotAsyncDelivery'
import { beginChannelTurn, endChannelTurn, forgetInFlightChannelTurns } from '../../../ai/agent-platform/channels/currentChannelTurn'

/**
 * `reportCallerFailure` 的判据（2026-12-10）：
 * a 有 origin → 以平台事件身份问一次祖师爷，把它的字按 part='failure' 投一条
 * b 同一单再来一次 → 只投一条（第二次 duplicate，仍算成功：手机上那份已经在）
 * c 没有 origin（内部批量动作）→ 一次都不问、一条都不投，记 origin-null
 * d 祖师爷这一轮空 → 不投、不编一句，具名 empty-answer
 * e 端口失败 → 不投，原因码原样带出（不折成「失败」）
 */
beforeEach(() => {
  forgetAskBotAsyncState()
  forgetInFlightChannelTurns()
})

function harness() {
  const send = vi.fn(async (_input: { conversationKey: string; text: string; requestId: string }) => ({
    ok: true as const,
    text: '失败了，卡在发送这一步。'
  }))
  const deliver = vi.fn(async (input: { requestKey: string; text: string; part?: string }) => {
    void input
    return 'delivered' as const
  })
  const logs: Array<{ event: string; fields?: Record<string, unknown> }> = []
  const report = createAskBotFailureReporter({
    send: send as never,
    deliver: deliver as never,
    log: (event, fields) => logs.push({ event, fields })
  })
  return { report, send, deliver, logs }
}

const call = { requestKey: 'r-1', callerBotId: 'chief-bot', targetBotId: 'dog-bot', code: 'invoke-failed' }

describe('reportCallerFailure：让祖师爷在同一段会话里再说一句', () => {
  it('a 有 origin → 问一次、按 part=failure 投一条', async () => {
    const { report, send, deliver } = harness()
    beginChannelTurn({ dispatchId: 'dispatch-a', conversationKey: 'hash-a', now: 0 })
    rememberAskBotOrigin('r-1')
    await expect(report(call)).resolves.toEqual({ ok: true })
    expect(send).toHaveBeenCalledOnce()
    // 这一轮不是用户提问：幂等键与读者提问分开。
    expect(send.mock.calls[0]?.[0]).toMatchObject({ conversationKey: 'hash-a', requestId: 'askbot-failure:r-1' })
    // 它的原话只经「失败句」这一条 part 出去，与成稿、署名分开。
    expect(deliver).toHaveBeenCalledOnce()
    expect(deliver.mock.calls[0]?.[0]).toMatchObject({ requestKey: 'r-1', text: '失败了，卡在发送这一步。', part: 'failure' })
  })

  it('c 没有 origin（内部批量动作）→ 一次都不问、一条都不投，记 origin-null', async () => {
    const { report, send, deliver, logs } = harness()
    await expect(report({ ...call, requestKey: 'batch-1' })).resolves.toEqual({ ok: false, code: 'origin-null' })
    expect(send).not.toHaveBeenCalled()
    expect(deliver).not.toHaveBeenCalled()
    expect(logs[0]).toMatchObject({ event: 'ask-bot-failure-report-skipped', fields: { reason: 'origin-null' } })
  })

  it('d 祖师爷这一轮什么都没写 → 不投、不替它编，具名 empty-answer', async () => {
    const { report, deliver } = harness()
    const sendEmpty = vi.fn(async () => ({ ok: true as const, text: '   ' }))
    const reporter = createAskBotFailureReporter({ send: sendEmpty as never, deliver: deliver as never })
    beginChannelTurn({ dispatchId: 'dispatch-a', conversationKey: 'hash-a', now: 0 })
    rememberAskBotOrigin('r-2')
    await expect(reporter({ ...call, requestKey: 'r-2' })).resolves.toEqual({ ok: false, code: 'empty-answer' })
    expect(deliver).not.toHaveBeenCalled()
  })

  it('e 端口失败 → 原因码原样带出，不折成一句「失败」', async () => {
    const { deliver } = harness()
    const sendFails = vi.fn(async () => ({ ok: false as const, kind: 'timeout', detail: 'no reply' }))
    const reporter = createAskBotFailureReporter({ send: sendFails as never, deliver: deliver as never })
    beginChannelTurn({ dispatchId: 'dispatch-a', conversationKey: 'hash-a', now: 0 })
    rememberAskBotOrigin('r-3')
    await expect(reporter({ ...call, requestKey: 'r-3' })).resolves.toEqual({ ok: false, code: 'timeout' })
    expect(deliver).not.toHaveBeenCalled()
  })

  it('f 问祖师爷的那一段：说清类别、只回一句、不许复述成稿、不许再派活、不许念代号', () => {
    const prompt = buildFailurePrompt({ code: 'invoke-failed' })
    expect(prompt).toContain('invoke-failed')
    expect(prompt).toContain('不要再派任何活')
    expect(prompt).toContain('不要复述成稿')
    expect(prompt).toContain('不要给出原因类别的代号')
  })
})

describe('同 part 重放不重复投（真出口）', () => {
  it('b 同一 requestKey 报两次失败 → 手机上只有一条，第二次算成功（duplicate）', async () => {
    const sink = vi.fn(async (_event: { text: string; turnId: string }) => ({ state: 'delivered' }))
    setAskBotAsyncDeliverySink(sink)
    const send = vi.fn(async () => ({ ok: true as const, text: '失败了，卡在发送这一步。' }))
    const report = createAskBotFailureReporter({ send: send as never })
    beginChannelTurn({ dispatchId: 'dispatch-a', conversationKey: 'hash-a', now: 0 })
    rememberAskBotOrigin('r-9')
    await expect(report({ ...call, requestKey: 'r-9' })).resolves.toEqual({ ok: true })
    await expect(report({ ...call, requestKey: 'r-9' })).resolves.toEqual({ ok: true })
    expect(sink).toHaveBeenCalledOnce()
    expect(sink.mock.calls[0]?.[0]).toMatchObject({ turnId: 'askbot:r-9:failure' })
    // 也不许再问第二遍：问那一轮同样花一次模型调用（第二次直接回 already-reported）。
    expect(send).toHaveBeenCalledOnce()
    void askBotSinkFromDelivery
    void deliverAskBotResult
  })
})
