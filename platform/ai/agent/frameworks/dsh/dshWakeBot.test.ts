import { describe, expect, it, vi } from 'vitest'

import { wakeDshBotByName, type WakeBotDeps } from './dshWakeBot.ts'
import { runInBotLane } from './dshBotLane.ts'

/**
 * 叫醒的退避重试（2026-12-15 真机）：续单改版审过之后叫祖师爷那一下撞上宿主 `bot/unavailable`
 * （「The message could not be confirmed saved to disk. Retry with the same requestId.」），
 * 旧实现一次失败就哑掉，改版无声消失。判据：
 * ① 同一个 requestId 连试几次，第二次成功就算叫醒；② 全失败时如实回失败码与次数，不假装叫醒；
 * ③ bot 找不到不重试（那不是暂时性问题）。
 */
const okResponse = (): Response => new Response('{}', { status: 200 })
const unavailableResponse = (): Response => new Response(JSON.stringify({ error: 'bot/unavailable' }), { status: 400 })

const depsOf = (responses: readonly (Response | null)[], sent: Array<Record<string, unknown>>): WakeBotDeps => {
  let index = 0
  return {
    findBotId: () => 'bot-1',
    readyUrl: async () => 'http://127.0.0.1:0/x',
    posterOf: async () => ({
      ok: true,
      post: async (_endpoint: string, payload: Record<string, unknown>) => {
        if (_endpoint === 'new-part') {
          return new Response(JSON.stringify({ ok: true, value: { sessionId: 'session-fresh' } }), { status: 200 })
        }
        sent.push(payload)
        const next = responses[index] ?? responses[responses.length - 1] ?? null
        index += 1
        return next
      }
    }) as never,
    retryDelaysMs: [0, 0, 0],
    sleep: async () => { await Promise.resolve() }
  }
}

describe('叫醒某只 bot：暂时性失败按同一个 requestId 重试', () => {
  it('宿主回 bot/unavailable 一次，第二次成功 → 叫醒成功，requestId 一模一样', async () => {
    const sent: Array<Record<string, unknown>> = []
    const outcome = await wakeDshBotByName(
      { botName: '祖师爷', text: '改版已过审：第 41 版', idempotencyKey: 'revision-wake:postgen:x:v41' },
      depsOf([unavailableResponse(), okResponse()], sent)
    )
    expect(outcome).toMatchObject({ ok: true, botId: 'bot-1', attempts: 2 })
    expect(sent).toHaveLength(2)
    // 同一个幂等键：宿主不会叫醒两遍。
    expect(new Set(sent.map((payload) => payload.requestId))).toEqual(new Set(['revision-wake:postgen:x:v41']))
  })

  it('一直失败 → 如实回失败码与尝试次数，不假装叫醒', async () => {
    const sent: Array<Record<string, unknown>> = []
    const outcome = await wakeDshBotByName(
      { botName: '祖师爷', text: 't', idempotencyKey: 'k' },
      depsOf([unavailableResponse()], sent)
    )
    expect(outcome).toMatchObject({ ok: false, code: 'send-http-400', attempts: 4 })
    expect(sent).toHaveLength(4)
  })

  it('bot 找不到不重试（不是暂时性问题）', async () => {
    const sent: Array<Record<string, unknown>> = []
    const outcome = await wakeDshBotByName(
      { botName: '祖师爷', text: 't', idempotencyKey: 'k' },
      { ...depsOf([okResponse()], sent), findBotId: () => undefined }
    )
    expect(outcome).toMatchObject({ ok: false, code: 'bot-not-found', attempts: 1 })
    expect(sent).toHaveLength(0)
  })

  it('叫醒前先换一段干净 part，并把新 sessionId 带进 send；重试沿用同一段', async () => {
    const calls: Array<{ endpoint: string; payload: Record<string, unknown> }> = []
    const outcome = await wakeDshBotByName(
      { botName: '辰龙 · 宏观发布', text: '改版已过审', idempotencyKey: 'revision-wake:x:v1' },
      {
        findBotId: () => 'bot-1',
        readyUrl: async () => 'http://127.0.0.1:0/x',
        posterOf: async () => ({
          ok: true,
          post: async (endpoint: string, payload: Record<string, unknown>) => {
            calls.push({ endpoint, payload })
            if (endpoint === 'new-part') {
              return new Response(JSON.stringify({ ok: true, value: { sessionId: 'session-fresh' } }), { status: 200 })
            }
            return calls.filter((call) => call.endpoint === 'send').length === 1
              ? unavailableResponse()
              : okResponse()
          }
        }) as never,
        retryDelaysMs: [0],
        sleep: async () => { await Promise.resolve() }
      }
    )
    expect(outcome).toMatchObject({ ok: true, attempts: 2 })
    expect(calls.filter((call) => call.endpoint === 'new-part')).toHaveLength(1)
    expect(calls.map((call) => call.endpoint)).toEqual(['new-part', 'send', 'send'])
    expect(calls.filter((call) => call.endpoint === 'send').every((call) => call.payload.sessionId === 'session-fresh')).toBe(true)
  })

  it('换段失败不阻塞叫醒：只记具名日志，仍按旧 part 发出', async () => {
    const logs: Array<{ event: string; fields: Record<string, unknown> }> = []
    const sent: Array<Record<string, unknown>> = []
    const outcome = await wakeDshBotByName(
      { botName: '辰龙 · 宏观发布', text: 't', idempotencyKey: 'k' },
      {
        ...depsOf([okResponse()], sent),
        log: (event, fields) => logs.push({ event, fields }),
        posterOf: async () => ({
          ok: true,
          post: async (endpoint: string, payload: Record<string, unknown>) => {
            if (endpoint === 'new-part') return new Response('bad', { status: 500 })
            sent.push(payload)
            return okResponse()
          }
        }) as never
      }
    )
    expect(outcome).toMatchObject({ ok: true, attempts: 1 })
    expect(sent[0]?.sessionId).toBe('bot-1')
    expect(logs[0]).toMatchObject({
      event: 'MI_DSH_FRESH_PART',
      fields: { runId: 'k', botId: 'bot-1', state: 'not-started', code: 'new-part-http-500' }
    })
  })

  it('固定角色不换段：叫醒祖师爷（channel-bot）只发 send，不发 new-part，保留原 sessionId', async () => {
    const endpoints: string[] = []
    const sent: Array<Record<string, unknown>> = []
    const outcome = await wakeDshBotByName(
      { botName: '祖师爷', text: '改版已过审', idempotencyKey: 'revision-wake:channel:v1' },
      {
        findBotId: () => 'session-founder',
        readyUrl: async () => 'http://127.0.0.1:0/x',
        posterOf: async () => ({
          ok: true,
          post: async (endpoint: string, payload: Record<string, unknown>) => {
            endpoints.push(endpoint)
            if (endpoint === 'send') sent.push(payload)
            return new Response('{}', { status: 200 })
          }
        }) as never,
        retryDelaysMs: []
      }
    )
    expect(outcome).toMatchObject({ ok: true, botId: 'session-founder' })
    expect(endpoints).toEqual(['send'])
    expect(sent[0]?.sessionId).toBe('session-founder')
  })

  it('跨入口排队：同一 bot 的分析任务在跑时，叫醒等它结束再换段（不落旧 part）', async () => {
    const events: string[] = []
    let release!: () => void
    const held = new Promise<void>((resolve) => { release = resolve })
    const analysis = runInBotLane({ botId: 'bot-1', workKey: 'analysis-run' }, async () => {
      events.push('analysis:start')
      await held
      events.push('analysis:end')
    })
    const waking = wakeDshBotByName(
      { botName: '辰龙 · 宏观发布', text: 't', idempotencyKey: 'wake-queued' },
      {
        findBotId: () => 'bot-1',
        readyUrl: async () => 'http://127.0.0.1:0/x',
        posterOf: async () => ({
          ok: true,
          post: async (endpoint: string) => {
            events.push(`wake:${endpoint}`)
            return endpoint === 'new-part'
              ? new Response(JSON.stringify({ ok: true, value: { sessionId: 'session-fresh' } }), { status: 200 })
              : new Response('{}', { status: 200 })
          }
        }) as never,
        retryDelaysMs: []
      }
    )
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(events).toEqual(['analysis:start'])
    release()
    await analysis
    expect(await waking).toMatchObject({ ok: true })
    expect(events).toEqual(['analysis:start', 'analysis:end', 'wake:new-part', 'wake:send'])
  })

  it('生产接线未传 log：换段失败仍落具名日志（默认 stdout）', async () => {
    const spy = vi.spyOn(console, 'log').mockImplementation(() => undefined)
    try {
      const outcome = await wakeDshBotByName(
        { botName: '辰龙 · 宏观发布', text: 't', idempotencyKey: 'wake-no-log' },
        {
          findBotId: () => 'bot-1',
          readyUrl: async () => 'http://127.0.0.1:0/x',
          posterOf: async () => ({
            ok: true,
            post: async (endpoint: string) => endpoint === 'new-part'
              ? new Response('bad', { status: 500 })
              : new Response('{}', { status: 200 })
          }) as never,
          retryDelaysMs: []
        }
      )
      expect(outcome).toMatchObject({ ok: true })
      expect(spy).toHaveBeenCalledWith(expect.stringContaining('MI_DSH_FRESH_PART'))
      expect(spy).toHaveBeenCalledWith(expect.stringContaining('new-part-http-500'))
    } finally {
      spy.mockRestore()
    }
  })
})
