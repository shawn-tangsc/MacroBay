import { describe, expect, it, vi } from 'vitest'

import { dshOutcomeOf } from './dshInvocationOutcome'
import { botTextsOf, createDshHttpTransport } from './dshHttpTransport'
import { createDshInvocationPort } from './dshInvocationPort'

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
    // 守卫：send 只许这三样。DSH 没有 per-run 工具策略，塞 allowedTools 是假承诺（2026-12-12）。
    expect(Object.keys(calls[1]!.payload).sort()).toEqual(['requestId', 'sessionId', 'text'])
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

  it('starts DSH on demand: no fixed url, the endpoint is resolved on each use', async () => {
    // 用户 2026-12-05：不该要求每次启动应用都去点开「AI（直连）」。地址改为按需解析，
    // 调用方接到 `dshProcess.start()`（幂等：ready 直接返回）。
    let ready = false
    const resolveUrl = vi.fn(async () => (ready
      ? { state: 'ready' as const, url: URL_WITH_TOKEN }
      : { state: 'unavailable' as const, reason: 'starting' }))
    const fetchImpl = (async (url: string, init?: RequestInit) => {
      if ((init?.method ?? 'GET') === 'GET') return new Response('', { status: 303, headers: { 'set-cookie': 'session=abc; Path=/' } })
      const body = JSON.parse(String(init?.body)) as { endpoint: string }
      return body.endpoint === 'chat' ? envelope(botPage([])) : envelope({ queued: true })
    }) as unknown as typeof fetch
    const transport = createDshHttpTransport({ resolveEndpoint: resolveUrl, fetchImpl })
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


  /**
   * 431（用户 2026-12-08 06:0x：重跑仍无反应，终于拿到真码）。
   *
   * 现场：Chromium 的会话罐里堆了 **71 条 `dsh-auth-*`**（每次 DSH 启动新增一条，按域名而不是按端口
   * 累积），合计约 16 KB，请求把它们整包带出去 → 服务端 `431 Request Header Fields Too Large`，
   * 响应体不是 JSON，于是被我们报成 `dsh-envelope-invalid`，真正的原因被吞掉了。
   * 三条：只发我们自己那张票（不带罐）、431 独立成码、信封失败要留状态码与脱敏片段。
   */
  it('never sends the accumulated cookie jar: handshake and send both run with credentials omit', async () => {
    const seen: Array<RequestInit | undefined> = []
    const fetchImpl = (async (_url: string, init?: RequestInit) => {
      seen.push(init)
      if ((init?.method ?? 'GET') === 'GET') {
        return new Response('', { status: 303, headers: { 'set-cookie': 'dsh-auth-abc123=xyz; Path=/' } })
      }
      const body = JSON.parse(String(init?.body)) as { endpoint: string }
      return body.endpoint === 'chat' ? envelope(botPage([])) : envelope({ queued: true })
    }) as unknown as typeof fetch
    const transport = createDshHttpTransport({ url: URL_WITH_TOKEN, fetchImpl })

    await transport.postMessage({ botId: 'session-rooster', text: 'x', idempotencyKey: 'k' })

    // 罐里那 16 KB 是历史票据，不是这次的身份：**发请求的那几跳一个都不许带罐**。
    // 握手那一跳必须带（`include`）：Set-Cookie 只有被会话收下才读得回来，
    // 而消息发不出去正是「读不到票 → 只能靠罐 → 罐里是上一次实例的旧票 → 401」（2026-12-08）。
    expect(seen.length).toBeGreaterThanOrEqual(3)
    const posts = seen.filter((init) => (init?.method ?? 'GET') !== 'GET')
    for (const init of posts) expect(init?.credentials).toBe('omit')
    // 我们只带自己握手拿到的那一张票。
    expect(JSON.stringify(posts)).toContain('dsh-auth-abc123=xyz')
  })

  it('mints the ticket through the session when Set-Cookie is unreadable (Chromium hides it)', async () => {
    /* 真机 2026-12-08：token 换 cookie 的响应是 303 + Set-Cookie，`net.fetch` 读不到这个头
       （forbidden response header），跟随重定向后拿到的是 SPA 那个 200 的头。
       于是 `cookie` 一直是 undefined，只能靠会话罐——罐里是上一次 DSH 实例的票 → 401。 */
    const posts: RequestInit[] = []
    const fetchImpl = (async (_url: string, init?: RequestInit) => {
      if ((init?.method ?? 'GET') === 'GET') return new Response('', { status: 200, headers: { 'content-type': 'text/html' } })
      posts.push(init ?? {})
      const body = JSON.parse(String(init?.body)) as { endpoint: string }
      const carriesTicket = JSON.stringify(init?.headers ?? {}).includes('dsh-auth-fresh=abc')
      if (!carriesTicket) return new Response('unauthorized', { status: 401 })
      return body.endpoint === 'chat' ? envelope(botPage([])) : envelope({ queued: true })
    }) as unknown as typeof fetch
    const transport = createDshHttpTransport({
      url: URL_WITH_TOKEN,
      fetchImpl,
      readAuthCookie: async () => 'dsh-auth-fresh=abc'
    })

    await transport.postMessage({ botId: 'session-rooster', text: 'x', idempotencyKey: 'k' })

    expect(posts.length).toBeGreaterThan(0)
    expect(JSON.stringify(posts)).toContain('dsh-auth-fresh=abc')
  })

  it('re-handshakes once after the instance rotates its token, instead of keeping the stale ticket', async () => {
    /* DSH 重启换端口换 token：传输层手里那张票属于上一个实例，带着它发只会 401。
       判据是「自己恢复」：401 后重走握手一次，第二次用新票成功，且失败不落到读者面前。 */
    let ticket = 'dsh-auth-old=1'
    const handshakes: string[] = []
    const fetchImpl = (async (url: string, init?: RequestInit) => {
      if ((init?.method ?? 'GET') === 'GET') {
        handshakes.push(url)
        // 第一次握手给出的票已经作废（模拟：Set-Cookie 不可读，只能靠会话读回旧票）
        return new Response('', { status: 200 })
      }
      const body = JSON.parse(String(init?.body)) as { endpoint: string }
      // 上一只实例的票已经作废：只有重走握手换来的新票能用。
      if (!JSON.stringify(init?.headers ?? {}).includes('dsh-auth-new=2')) return new Response('unauthorized', { status: 401 })
      return body.endpoint === 'chat' ? envelope(botPage([])) : envelope({ queued: true })
    }) as unknown as typeof fetch
    const transport = createDshHttpTransport({
      url: URL_WITH_TOKEN,
      fetchImpl,
      // 前两次读回旧票，重走握手后给出新票——正是真机上「实例换了，会话里先读到旧的」那种形状。
      readAuthCookie: async () => {
        const value = handshakes.length >= 2 ? (ticket = 'dsh-auth-new=2') : ticket
        return value
      }
    })

    await transport.postMessage({ botId: 'session-rooster', text: 'x', idempotencyKey: 'k' })

    expect(handshakes.length).toBeGreaterThanOrEqual(2)
    expect(ticket).toBe('dsh-auth-new=2')
  })

  it('keeps dsh-unauthorized when the rebuilt credential is refused too, and logs the three steps', async () => {
    /* 判据二/三（用户 2026-12-08）：两次都 401 时仍报 `dsh-unauthorized`，不许吞成超时或空回答；
       日志里要能看出「首次 401 → 重建凭据 → 重试」，且只重试一次。 */
    const retries: unknown[] = []
    let posts = 0
    const fetchImpl = (async (_url: string, init?: RequestInit) => {
      if ((init?.method ?? 'GET') === 'GET') return new Response('', { status: 200 })
      posts += 1
      return new Response('unauthorized', { status: 401 })
    }) as unknown as typeof fetch
    const transport = createDshHttpTransport({
      url: URL_WITH_TOKEN,
      fetchImpl,
      readAuthCookie: async () => 'dsh-auth-x=1',
      onAuthRetry: (fields) => { retries.push(fields) }
    })

    const posted = await transport.postMessage({ botId: 'session-rooster', text: 'x', idempotencyKey: 'k' })

    expect(dshOutcomeOf(posted.snapshot)).toMatchObject({ state: 'failed', code: 'dsh-unauthorized' })
    // 只重试一次：首跳 + 重建后的那一次（+ 有票时的罐兜底一次）。
    expect(posts).toBeLessThanOrEqual(3)
    expect(retries).toHaveLength(1)
    expect(retries[0]).toMatchObject({ first: 'unauthorized', ticketRebuilt: true, second: 401 })
  })

  it('maps 431 to its own code, never to unauthorized', async () => {
    const fetchImpl = (async (_url: string, init?: RequestInit) => {
      if ((init?.method ?? 'GET') === 'GET') return new Response('', { status: 303, headers: { 'set-cookie': 'dsh-auth-a=1; Path=/' } })
      return new Response('<html>Request Header Fields Too Large</html>', { status: 431 })
    }) as unknown as typeof fetch
    const transport = createDshHttpTransport({ url: URL_WITH_TOKEN, fetchImpl })

    const posted = await transport.postMessage({ botId: 'session-rooster', text: 'x', idempotencyKey: 'k' })

    expect(posted.snapshot).toMatchObject({ status: 'failed', error: { code: 'dsh-handshake-headers-too-large' } })
    const outcome = dshOutcomeOf(posted.snapshot)
    expect(outcome).toMatchObject({ state: 'failed', code: 'dsh-handshake-headers-too-large', retryable: true })
    // 它不是「凭据不对」：重试前要做的是清掉过大的请求头，不是去设置里改密钥。
    expect(outcome).not.toMatchObject({ code: 'dsh-unauthorized' })
  })

  it('keeps the http status and a redacted body snippet when the envelope is not JSON', async () => {
    const fetchImpl = (async (_url: string, init?: RequestInit) => {
      if ((init?.method ?? 'GET') === 'GET') return new Response('', { status: 303, headers: { 'set-cookie': 'dsh-auth-a=1; Path=/' } })
      // 服务端回了 HTML 错误页（旧实现只知道「信封不合法」，不知道是多少、回了什么）。
      return new Response('<html>500 </html> token=secret-token-value body', { status: 500 })
    }) as unknown as typeof fetch
    const transport = createDshHttpTransport({ url: URL_WITH_TOKEN, fetchImpl })

    const posted = await transport.postMessage({ botId: 'session-rooster', text: 'x', idempotencyKey: 'k' })

    const message = posted.snapshot.error?.message ?? ''
    expect(posted.snapshot).toMatchObject({ status: 'failed', error: { code: 'dsh-envelope-invalid' } })
    expect(message).toContain('500')
    expect(message).toContain('<html>')
    // 正文里的 token 不许原样进日志/库。
    expect(message).not.toContain('secret-token-value')
  })

  it('logs the header names and byte sizes it sends, and nothing from the jar it cannot see', async () => {
    const events: Array<Record<string, unknown>> = []
    const fetchImpl = (async (_url: string, init?: RequestInit) => {
      if ((init?.method ?? 'GET') === 'GET') return new Response('', { status: 303, headers: { 'set-cookie': 'dsh-auth-abc=1; Path=/' } })
      const body = JSON.parse(String(init?.body)) as { endpoint: string }
      return body.endpoint === 'chat' ? envelope(botPage([])) : envelope({ queued: true })
    }) as unknown as typeof fetch
    const transport = createDshHttpTransport({ url: URL_WITH_TOKEN, fetchImpl, onSend: (event) => events.push(event) })

    await transport.postMessage({ botId: 'session-rooster', text: 'x', idempotencyKey: 'k' })

    const last = events.at(-1) ?? {}
    const headers = last.headers as Array<{ name: string; bytes: number }> | undefined
    expect(headers?.map((entry) => entry.name)).toEqual(['content-type', 'cookie'])
    for (const entry of headers ?? []) expect(entry.bytes).toBeGreaterThan(0)
    expect(last.credentials).toBe('omit')
    // 头里只有名字与字节数：值不进日志。
    expect(JSON.stringify(last)).not.toContain('dsh-auth-abc')
  })

  /**
   * 用户 2026-12-08 06:0x：运行挂着、io 停在 inflight，而日志里**一行 dsh-send 都没有**——
   * 因为那一行是「发送返回之后」才写的。意图必须在请求出站**之前**就落盘，否则挂住时没有痕迹。
   */
  it('writes the intent line before the request goes out, even if the hop hangs', async () => {
    const events: Array<Record<string, unknown>> = []
    const fetchImpl = (async (_url: string, init?: RequestInit) => {
      if ((init?.method ?? 'GET') === 'GET') return new Response('', { status: 303, headers: { 'set-cookie': 'dsh-auth-a=1; Path=/' } })
      // 基线那一跳收下连接却不应答。
      return await new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new Error('aborted')))
      })
    }) as unknown as typeof fetch
    const transport = createDshHttpTransport({ url: URL_WITH_TOKEN, fetchImpl, hopTimeoutMs: 20, onSend: (event) => events.push(event) })

    await transport.postMessage({ botId: 'session-rooster', text: 'x', idempotencyKey: 'k' })

    // 第一行是意图（此刻请求还没回来），最后一行才是结果。
    expect(events[0]).toMatchObject({ state: 'sending', botId: 'session-rooster' })
    expect(events[0]?.readyMs).toBeGreaterThanOrEqual(0)
    expect(events[0]?.headers).toBeDefined()
    expect(events.at(-1)).toMatchObject({ state: 'failed', code: 'dsh-read-timeout' })
  })

  it('reads only bot text items, ignoring tool steps and empty bubbles', () => {
    expect(botTextsOf({ items: [{ kind: 'bot', text: '答案', seq: 3 }, { kind: 'tool', text: 'x', seq: 4 }, { kind: 'bot', text: '   ', seq: 5 }] }))
      .toEqual([{ seq: 3, text: '答案' }])
  })

  it('readProgress counts DSH step/token progress even when the model has emitted no bot text yet', async () => {
    // 2026-12-26 真机：白尾/朱尾重启后的两单都是两段长推理+工具调用（50s/90s），
    // 期间 chat 里没有任何 bot 正文；旧 readProgress 只看正文，120s 零进展 → dsh-run-not-started。
    let statsCalls = 0
    const fetchImpl = (async (_url: string, init?: RequestInit) => {
      if ((init?.method ?? 'GET') === 'GET') return new Response('', { status: 303, headers: { 'set-cookie': 'session=abc; Path=/' } })
      const body = JSON.parse(String(init?.body)) as { endpoint: string; payload: Record<string, unknown> }
      if (body.endpoint === 'chat') return envelope({ sessionId: 'session-abc', items: [], cursor: null })
      if (body.endpoint === 'run-stats') {
        statsCalls += 1
        return envelope({
          sessionStats: { turns: 1, steps: statsCalls, llmMs: 0, toolMs: 0, ttftMs: 0, ttftSteps: 0, decodeMs: 0, decodeTokens: 0 },
          tokenUsage: { uncachedInputTokens: statsCalls * 100, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }
        })
      }
      return envelope({ queued: true })
    }) as unknown as typeof fetch
    const transport = createDshHttpTransport({ url: URL_WITH_TOKEN, fetchImpl })

    const first = await transport.readProgress!('session-abc')
    const second = await transport.readProgress!('session-abc')

    // 没有 bot 正文：events/usage 保持 0；steps（turns 1 + 闭合 steps 1/2 = 2/3）、token 100/200 是独立信号。
    expect(first).toEqual({ events: 0, usage: 0, steps: 2, tokens: 100 })
    expect(second).toEqual({ events: 0, usage: 0, steps: 3, tokens: 200 })
  })

  it('a 140s run whose first bot text comes at the end is not misclassified as dsh-run-not-started', async () => {
    // 2026-12-26 14:49 真机复现：白尾/朱尾首问在 120s 看门狗到点时还没有任何 bot 正文，
    // 但 step 已经在 50s 左右结束过（run-stats 的 steps/token 已推进），两单实际在 140s 完成。
    let clock = 0
    const fetchImpl = (async (_url: string, init?: RequestInit) => {
      if ((init?.method ?? 'GET') === 'GET') return new Response('', { status: 303, headers: { 'set-cookie': 'session=abc; Path=/' } })
      const body = JSON.parse(String(init?.body)) as { endpoint: string }
      if (body.endpoint === 'chat') {
        return envelope({ sessionId: 'session-abc', items: clock >= 130_000 ? [{ kind: 'bot', text: '答案', seq: 1 }] : [], cursor: null })
      }
      if (body.endpoint === 'run-stats') {
        return envelope({
          sessionStats: { turns: 1, steps: clock >= 50_000 ? 1 : 0, llmMs: 0, toolMs: 0, ttftMs: 0, ttftSteps: 0, decodeMs: 0, decodeTokens: 0 },
          tokenUsage: { uncachedInputTokens: clock >= 50_000 ? 100 : 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }
        })
      }
      return envelope(true)
    }) as unknown as typeof fetch
    const transport = createDshHttpTransport({ url: URL_WITH_TOKEN, fetchImpl })
    const port = createDshInvocationPort({
      transport,
      now: () => clock,
      // 真 sleep 让 bounded() 的 readRun 有机会先于「超时那一跳」返回（测试里 sleep 立即 resolve 会抢赢真实 fetch）。
      sleep: async (ms) => { clock += ms; await new Promise((resolve) => setTimeout(resolve, 0)) }
    })

    const result = await port.invoke({ botId: 'session-abc', idempotencyKey: 'k', text: 'x', timeoutMs: 300_000, pollMs: 2_000 })

    expect(result.outcome).toMatchObject({ state: 'completed', text: '答案' })
    expect(clock).toBeGreaterThanOrEqual(130_000)
  })

  it('keeps the bot-text progress signal when run-stats is unavailable', async () => {
    const fetchImpl = (async (_url: string, init?: RequestInit) => {
      if ((init?.method ?? 'GET') === 'GET') return new Response('', { status: 303, headers: { 'set-cookie': 'session=abc; Path=/' } })
      const body = JSON.parse(String(init?.body)) as { endpoint: string }
      if (body.endpoint === 'chat') return envelope(botPage(['答案']))
      if (body.endpoint === 'run-stats') return new Response('', { status: 405 })
      return envelope(true)
    }) as unknown as typeof fetch
    const transport = createDshHttpTransport({ url: URL_WITH_TOKEN, fetchImpl })

    await expect(transport.readProgress!('session-abc')).resolves.toEqual({ events: 1, usage: 2, steps: 0, tokens: 0 })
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

  /**
   * 冷启动窗口（用户 2026-12-08 05:2x：消息根本没送进去，Harness 里看不到对话）。
   *
   * 真机时序：运行 21:26:27 建好、DSH 子进程 21:26:28 才被拉起、21:26:30 才 ready，
   * 而发送那一跳**没有上限**，于是整条链路停在「发送中」47 分钟。
   * 三条分别钉：未就绪不许发、发送到点必须具名收尾、基线没读到不许把旧回答当这一轮的。
   */
  it('never sends into the cold-start window: not-ready is a named, retryable failure and no request leaves', async () => {
    const fetchImpl = vi.fn()
    const transport = createDshHttpTransport({
      resolveEndpoint: () => ({ state: 'not-ready', waitedMs: 20_000 }),
      fetchImpl: fetchImpl as unknown as typeof fetch
    })

    const posted = await transport.postMessage({ botId: 'session-rooster', text: '这一问', idempotencyKey: 'k' })

    expect(posted.snapshot).toMatchObject({ status: 'failed', error: { code: 'dsh-not-ready' } })
    // 可重试、且**不是**系统级那一档（那是「进程起不来」，这个只是还没起好）。
    expect(dshOutcomeOf(posted.snapshot)).toMatchObject({ state: 'failed', code: 'dsh-not-ready', retryable: true })
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('bounds the send hop: a host that takes the request and never answers fails by name', async () => {
    const fetchImpl = (async (_url: string, init?: RequestInit) => {
      if ((init?.method ?? 'GET') === 'GET') return new Response('', { status: 303, headers: { 'set-cookie': 'session=abc; Path=/' } })
      const body = JSON.parse(String(init?.body)) as { endpoint: string }
      if (body.endpoint === 'chat') return envelope(botPage([]))
      // 收下连接却永不应答：真机就是这样，没有任何一层给它收尾。
      return await new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new Error('aborted')))
      })
    }) as unknown as typeof fetch
    const transport = createDshHttpTransport({ url: URL_WITH_TOKEN, fetchImpl, hopTimeoutMs: 20 })

    const posted = await transport.postMessage({ botId: 'session-rooster', text: 'x', idempotencyKey: 'k' })

    expect(posted.snapshot).toMatchObject({ status: 'failed', error: { code: 'dsh-send-timeout' } })
  })

  it('never attributes an old answer to this run when the baseline read never came back', async () => {
    // 基线没读到就发出去更糟：`readRun` 会把页里**所有旧回答**当这一轮的输出（假成功）。
    const fetchImpl = (async (_url: string, init?: RequestInit) => {
      if ((init?.method ?? 'GET') === 'GET') return new Response('', { status: 303, headers: { 'set-cookie': 'session=abc; Path=/' } })
      return await new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new Error('aborted')))
      })
    }) as unknown as typeof fetch
    const transport = createDshHttpTransport({ url: URL_WITH_TOKEN, fetchImpl, hopTimeoutMs: 20 })

    const posted = await transport.postMessage({ botId: 'session-rooster', text: 'x', idempotencyKey: 'k' })

    expect(posted.snapshot).toMatchObject({ status: 'failed', error: { code: 'dsh-read-timeout' } })
    // 没有基线就不许判完成：拿不到「这一轮从哪开始」，只能算还没结果。
    await expect(transport.readRun('session-rooster')).resolves.toMatchObject({ status: 'running' })
  })
})
