import { describe, expect, it, vi } from 'vitest'

import { dshOutcomeOf } from './dshInvocationOutcome'
import { botTextsOf, createDshHttpTransport } from './dshHttpTransport'

/**
 * host 桥传输层（`POST /api/bot { endpoint, payload }`）。真机 2026-12-05：
 * `/v1/bots/{id}/messages` 打 host 端口回 405——那是另一套要单独起的服务，不是这条路。
 *
 * 终态是**降级判据**（`chat` 没有状态字段）：基线后出现 bot 文本 + 连续两次无新增。
 */
const URL_WITH_TOKEN = 'http://127.0.0.1:5000/?token=secret-token'
const botPage = (texts: readonly string[], seqBase = 1) => ({
  sessionId: 'session-abc',
  items: texts.map((text, index) => ({ kind: 'bot', text, seq: seqBase + index })),
  cursor: null
})
const envelope = (value: unknown) => new Response(JSON.stringify({ ok: true, value }), { status: 200, headers: { 'content-type': 'application/json' } })

const transportOf = (handlers: {
  chat: () => unknown
  send?: () => Response
  fetchLog?: string[]
}) => (async (url: string, init?: RequestInit) => {
  handlers.fetchLog?.push(url)
  if ((init?.method ?? 'GET') === 'GET') return new Response('', { status: 303, headers: { 'set-cookie': 'session=abc; Path=/' } })
  const body = JSON.parse(String(init?.body)) as { endpoint: string }
  if (body.endpoint === 'chat') return envelope(handlers.chat())
  return handlers.send?.() ?? envelope({ queued: true })
}) as unknown as typeof fetch

describe('DSH host 桥传输层', () => {
  it('talks the host bridge: /api/bot with endpoint+payload, never /v1', async () => {
    const calls: Array<{ url: string; endpoint: string; payload: Record<string, unknown> }> = []
    const fetchImpl = (async (url: string, init?: RequestInit) => {
      if ((init?.method ?? 'GET') === 'GET') return new Response('', { status: 303, headers: { 'set-cookie': 'session=abc; Path=/' } })
      const body = JSON.parse(String(init?.body)) as { endpoint: string; payload: Record<string, unknown> }
      calls.push({ url, endpoint: body.endpoint, payload: body.payload })
      if (body.endpoint === 'chat') return envelope(botPage([]))
      return envelope({ queued: true })
    }) as unknown as typeof fetch
    const transport = createDshHttpTransport({ url: URL_WITH_TOKEN, fetchImpl })
    await transport.postMessage({ botId: 'session-abc', text: '在吗', idempotencyKey: 'k-1' })
    // 逐字断言：走 /api/bot，body 里带 endpoint 与 payload（写错即红）。
    for (const call of calls) {
      expect(call.url).toBe('http://127.0.0.1:5000/api/bot')
      expect(call.url).not.toContain('/v1')
    }
    expect(calls.map((call) => call.endpoint)).toEqual(['chat', 'send'])
    expect(calls[1]!.payload).toMatchObject({ sessionId: 'session-abc', text: '在吗', requestId: 'k-1' })
  })

  it('uses the documented fallback completion: new bot text plus two quiet polls', async () => {
    let polls = 0
    const fetchImpl = transportOf({
      chat: () => {
        polls += 1
        // 第一次（基线）空；之后出现一条；再两次没有新增 → 判完成。
        return polls <= 1 ? botPage([]) : botPage(['在'])
      }
    })
    const transport = createDshHttpTransport({ url: URL_WITH_TOKEN, fetchImpl })
    const posted = await transport.postMessage({ botId: 'session-abc', text: '在吗', idempotencyKey: 'k' })
    expect(posted.snapshot.status).toBe('running')
    expect(await transport.readRun('session-abc')).toMatchObject({ status: 'running' })
    expect(await transport.readRun('session-abc')).toMatchObject({ status: 'running' })
    expect(await transport.readRun('session-abc')).toMatchObject({ status: 'completed', output: { text: '在' } })
  })

  /**
   * 2026-12-06 真机：酉鸡页面满 60 条之后，新回答把最老的一条挤出去，**页内 bot 行数不变**。
   * 旧判据拿「条数」当基线，于是永远看不到「新文本」，每问都白等 120 秒 watchdog ——
   * 19:20 那次 Q1 明明 1 秒就答完了，端口却报 timeout。
   * 判据改成按 seq：只要出现比基线更大的 seq 的 bot 文本，就是这一轮的输出。
   */
  it('sees the answer when the chat page is full and its row count never changes', async () => {
    // 一页固定 60 条（30 条 bot + 30 条用户）；新回答进来时最老的一对滑出窗口。
    const fullPage = (botTexts: readonly string[], offset = 0) => ({
      sessionId: 'session-abc',
      items: botTexts.flatMap((text, index) => [
        { kind: 'bot', text, seq: 100 + (offset + index) * 2 },
        { kind: 'user', text: `问 ${offset + index}`, seq: 101 + (offset + index) * 2 }
      ]),
      cursor: null
    })
    const before = Array.from({ length: 30 }, (_, index) => `旧回答 ${index}`)
    const after = [...before.slice(1), '过去 8 小时上涨：BTC +2.24%']
    let polls = 0
    const fetchImpl = transportOf({
      chat: () => {
        polls += 1
        // 基线是满页；之后每一页都还是 30 条 bot 文本（旧的那条被挤掉了）。
        return polls <= 1 ? fullPage(before) : fullPage(after, 1)
      }
    })
    const transport = createDshHttpTransport({ url: URL_WITH_TOKEN, fetchImpl })
    await transport.postMessage({ botId: 'session-abc', text: '这一问', idempotencyKey: 'k-full' })
    expect(await transport.readRun('session-abc')).toMatchObject({ status: 'running' })
    expect(await transport.readRun('session-abc')).toMatchObject({ status: 'running' })
    expect(await transport.readRun('session-abc')).toMatchObject({
      status: 'completed', output: { text: '过去 8 小时上涨：BTC +2.24%' }
    })
  })

  it('maps 405 to its own code instead of a generic run failure', async () => {
    const fetchImpl = (async (_url: string, init?: RequestInit) => {
      if ((init?.method ?? 'GET') === 'GET') return new Response('', { status: 303 })
      return new Response('', { status: 405 })
    }) as unknown as typeof fetch
    const transport = createDshHttpTransport({ url: URL_WITH_TOKEN, fetchImpl })
    const posted = await transport.postMessage({ botId: 'session-abc', text: 'x', idempotencyKey: 'k' })
    expect(posted.snapshot).toMatchObject({ error: { code: 'http-405' } })
    expect(dshOutcomeOf(posted.snapshot)).toMatchObject({ state: 'failed', code: 'dsh-endpoint-method', retryable: false })
  })

  it('starts DSH on demand: no fixed url, resolveUrl is asked each use', async () => {
    // 用户 2026-12-05：不该要求每次启动应用都去点开「AI（直连）」。地址改为按需解析，
    // 调用方接到 `bypassEmbedProcess.start()`（幂等：ready 直接返回）。
    let ready = false
    const resolveUrl = vi.fn(async () => (ready ? URL_WITH_TOKEN : undefined))
    const fetchImpl = (async (url: string, init?: RequestInit) => {
      if ((init?.method ?? 'GET') === 'GET') return new Response('', { status: 303, headers: { 'set-cookie': 'session=abc; Path=/' } })
      const body = JSON.parse(String(init?.body)) as { endpoint: string }
      return body.endpoint === 'chat' ? envelope(botPage([])) : envelope({ queued: true })
    }) as unknown as typeof fetch
    const transport = createDshHttpTransport({ resolveUrl, fetchImpl })
    // 还没起来：具名失败，不发请求。
    expect(await transport.postMessage({ botId: 'session-abc', text: 'x', idempotencyKey: 'k' }))
      .toMatchObject({ snapshot: { error: { code: 'dsh-unavailable' } } })
    ready = true
    expect(await transport.postMessage({ botId: 'session-abc', text: 'x', idempotencyKey: 'k' }))
      .toMatchObject({ snapshot: { status: 'running' } })
    // 每次用都问一次——「已经 ready 就不再 start」由被调方（process.start 幂等）保证，这里不缓存。
    expect(resolveUrl.mock.calls.length).toBeGreaterThanOrEqual(2)
  })

  it('logs the fallback heuristic once per run', async () => {
    const onHeuristic = vi.fn()
    let polls = 0
    const fetchImpl = transportOf({ chat: () => { polls += 1; return polls <= 1 ? botPage([]) : botPage(['在']) } })
    const transport = createDshHttpTransport({ url: URL_WITH_TOKEN, fetchImpl, onHeuristic })
    await transport.postMessage({ botId: 'session-b', text: 'x', idempotencyKey: 'k' })
    await transport.readRun('session-b')
    await transport.readRun('session-b')
    await transport.readRun('session-b')
    expect(onHeuristic).toHaveBeenCalledTimes(1)
  })

  it('reads only bot text items, ignoring tool steps and empty bubbles', () => {
    expect(botTextsOf({ items: [{ kind: 'bot', text: '答案', seq: 3 }, { kind: 'tool', text: 'x', seq: 4 }, { kind: 'bot', text: '   ', seq: 5 }] }))
      .toEqual([{ seq: 3, text: '答案' }])
  })

  it('opens a clean part with new-part { manual: true, clean: true } and returns its session id', async () => {
    const calls: Array<{ endpoint: string; payload: Record<string, unknown> }> = []
    const fetchImpl = (async (_url: string, init?: RequestInit) => {
      if ((init?.method ?? 'GET') === 'GET') return new Response('', { status: 303, headers: { 'set-cookie': 'session=abc; Path=/' } })
      const body = JSON.parse(String(init?.body)) as { endpoint: string; payload: Record<string, unknown> }
      calls.push({ endpoint: body.endpoint, payload: body.payload })
      return envelope({ sessionId: 'session-new' })
    }) as unknown as typeof fetch
    const transport = createDshHttpTransport({ url: URL_WITH_TOKEN, fetchImpl })

    await expect(transport.startFreshPart!({ botId: 'session-monkey' }))
      .resolves.toEqual({ ok: true, sessionId: 'session-new' })

    const call = calls.find((entry) => entry.endpoint === 'new-part')
    // 只换 part：manual + clean 是「新会话不带上一条」，payload 写错即红。
    expect(call?.payload).toEqual({ botId: 'session-monkey', manual: true, clean: true })
  })

  it('keeps the bridge refusal message for new-part, and rejects a response without a session id', async () => {
    const fetchImpl = (async (_url: string, init?: RequestInit) => {
      if ((init?.method ?? 'GET') === 'GET') return new Response('', { status: 303 })
      const body = JSON.parse(String(init?.body)) as { endpoint: string }
      if (body.endpoint === 'new-part') {
        return new Response(JSON.stringify({
          ok: false,
          error: { code: 'bot/refused', message: 'Wait for the current turn to finish before starting a new part' }
        }), { status: 200, headers: { 'content-type': 'application/json' } })
      }
      return envelope({})
    }) as unknown as typeof fetch
    const transport = createDshHttpTransport({ url: URL_WITH_TOKEN, fetchImpl })

    await expect(transport.startFreshPart!({ botId: 'session-monkey' })).resolves.toEqual({
      ok: false, code: 'bot/refused', message: 'Wait for the current turn to finish before starting a new part'
    })
  })

  it('sends to the explicit fresh-part session instead of the bot id', async () => {
    const sent: Array<Record<string, unknown>> = []
    const fetchImpl = (async (_url: string, init?: RequestInit) => {
      if ((init?.method ?? 'GET') === 'GET') return new Response('', { status: 303, headers: { 'set-cookie': 'session=abc; Path=/' } })
      const body = JSON.parse(String(init?.body)) as { endpoint: string; payload: Record<string, unknown> }
      if (body.endpoint === 'chat') return envelope(botPage([]))
      sent.push(body.payload)
      return envelope(true)
    }) as unknown as typeof fetch
    const transport = createDshHttpTransport({ url: URL_WITH_TOKEN, fetchImpl })

    await transport.postMessage({ botId: 'session-monkey', sessionId: 'session-new', text: '任务', idempotencyKey: 'k' })

    expect(sent.at(-1)).toMatchObject({ sessionId: 'session-new', text: '任务', requestId: 'k' })
  })
})
