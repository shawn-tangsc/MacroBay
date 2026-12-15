import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, it, vi } from 'vitest'

import {
  NEW_PART_CONCURRENCY,
  NEW_PART_FIRST_FRAME_TIMEOUT_MS,
  NEW_PART_ON_STARTUP,
  NEW_PART_OPENING,
  createNewPartLaunchGate,
  newPartOnStartupEnabled,
  startNewPartForBots,
  startNewPartForBotsOncePerLaunch,
  startNewPartOnReady
} from './bypassEmbedDsBotNewPart.ts'
import { readBotsForRoster } from './bypassEmbedDsBotRosterInputs.ts'
import { markRendererFirstFrame, resetRendererFirstFrameForTests } from '@platform/desktop/window/rendererFirstFrame.ts'

function dshHomeWithBots(): string {
  const home = mkdtempSync(join(tmpdir(), 'dsh-newpart-'))
  mkdirSync(join(home, 'bot'), { recursive: true })
  writeFileSync(join(home, 'bot', 'state.json'), JSON.stringify({
    bots: {
      'session-chief': { id: 'session-chief', name: '小道童一卦' },
      'session-snake': { id: 'session-snake', name: '巳蛇 · 新闻编辑部' },
      'session-other': { id: 'session-other', name: '子鼠 · 行情观察台' },
      'session-channel': { id: 'session-channel', name: '祖师爷' }
    }
  }), 'utf8')
  return home
}

function fakeFetch(input: { failBot?: string } = {}): { calls: Array<{ endpoint?: string; botId?: string; sessionId?: string; text?: string }>; fetchImpl: typeof fetch } {
  const calls: Array<{ endpoint?: string; botId?: string; sessionId?: string; text?: string }> = []
  const fetchImpl = (async (url: string, init?: { method?: string; body?: string }) => {
    if ((init?.method ?? 'GET') === 'GET') {
      return new Response('ok', { status: 200, headers: { 'set-cookie': 'c=1; Path=/' } })
    }
    const body = JSON.parse(String(init?.body ?? '{}')) as { endpoint?: string; payload?: { botId?: string; sessionId?: string; text?: string } }
    calls.push({ endpoint: body.endpoint, botId: body.payload?.botId, sessionId: body.payload?.sessionId, text: body.payload?.text })
    if (body.endpoint === 'new-part' && input.failBot !== undefined && body.payload?.botId === input.failBot) {
      return new Response('bad', { status: 500 })
    }
    return new Response(JSON.stringify({ ok: true }), { status: 200 })
  }) as unknown as typeof fetch
  return { calls, fetchImpl }
}

describe('启动时给应用内 bot 换段（2026-12-12 用户定）', () => {
  it('① 每个目标 bot 各调一次 new-part（不在名单里的不调）', async () => {
    const { calls, fetchImpl } = fakeFetch()
    const result = await startNewPartForBots({
      url: 'http://127.0.0.1:1/?token=x', dshHome: dshHomeWithBots(), fetchImpl,
      botNames: ['小道童一卦', '巳蛇 · 新闻编辑部'], openingFor: ['小道童一卦']
    })
    expect(calls.filter((call) => call.endpoint === 'new-part').map((call) => call.botId)).toEqual(['session-chief', 'session-snake'])
    expect(result).toEqual({ started: 2, failed: 0 })
  })

  it('② 换段之后给管理员发一句新段开场', async () => {
    const { calls, fetchImpl } = fakeFetch()
    await startNewPartForBots({
      url: 'http://127.0.0.1:1/?token=x', dshHome: dshHomeWithBots(), fetchImpl,
      botNames: ['小道童一卦', '祖师爷'], openingFor: ['小道童一卦', '祖师爷']
    })
    const sends = calls.filter((call) => call.endpoint === 'send')
    expect(sends.length).toBeGreaterThanOrEqual(1)
    expect(sends[0]?.sessionId).toBe('session-chief')
    expect(sends[0]?.text).toBe(NEW_PART_OPENING)
  })

  it('③ 某个 bot 换段失败 → 只记 warn、补一次，仍失败只算那一只，其它照常、不抛', async () => {
    const { calls, fetchImpl } = fakeFetch({ failBot: 'session-snake' })
    const logs: string[] = []
    const result = await startNewPartForBots({
      url: 'http://127.0.0.1:1/?token=x', dshHome: dshHomeWithBots(), fetchImpl,
      botNames: ['小道童一卦', '巳蛇 · 新闻编辑部'], retryDelayMs: 0, log: (event) => { logs.push(event) }
    })
    expect(result).toEqual({ started: 1, failed: 1 })
    // 第一次一只一次，加上失败那只的补跑：3 次（补跑只一次，不许无限重试）。
    expect(calls.filter((call) => call.endpoint === 'new-part')).toHaveLength(3)
    expect(logs).toContain('new-part-failed')
    expect(logs).toContain('new-part-retry')
  })
})

describe('换段按「本次应用启动」一次（用户 2026-12-13：每次启动切一次，不启动不切）', () => {
  it('同一次启动里第二次 ready 不再换段：一条 new-part 都不发，日志记 already-this-launch', async () => {
    const launch = createNewPartLaunchGate()
    const dshHome = dshHomeWithBots()
    const first = fakeFetch()
    await startNewPartForBotsOncePerLaunch({
      url: 'http://127.0.0.1:1/?token=x', dshHome, launch, fetchImpl: first.fetchImpl, botNames: ['小道童一卦']
    })
    expect(first.calls.filter((call) => call.endpoint === 'new-part')).toHaveLength(1)

    // 子进程崩溃重启 → 又一次 ready：本次启动已经换过，不许再切掉正在跑的会话。
    const second = fakeFetch()
    const logs: string[] = []
    const result = await startNewPartForBotsOncePerLaunch({
      url: 'http://127.0.0.1:1/?token=x', dshHome, launch, fetchImpl: second.fetchImpl,
      botNames: ['小道童一卦'], log: (event) => { logs.push(event) }
    })
    expect(result).toEqual({ started: 0, failed: 0 })
    expect(second.calls).toHaveLength(0)
    expect(logs).toContain('new-part-skipped')
  })

  it('应用重启（新的一次启动）再切一次', async () => {
    const dshHome = dshHomeWithBots()
    await startNewPartForBotsOncePerLaunch({
      url: 'http://127.0.0.1:1/?token=x', dshHome, launch: createNewPartLaunchGate(),
      fetchImpl: fakeFetch().fetchImpl, botNames: ['小道童一卦']
    })
    const next = fakeFetch()
    const result = await startNewPartForBotsOncePerLaunch({
      url: 'http://127.0.0.1:1/?token=x', dshHome, launch: createNewPartLaunchGate(),
      fetchImpl: next.fetchImpl, botNames: ['小道童一卦']
    })
    expect(result).toEqual({ started: 1, failed: 0 })
    expect(next.calls.filter((call) => call.endpoint === 'new-part')).toHaveLength(1)
  })

  it('一个都没换成不占闸：同一次启动的下一次 ready 还能重试（那时会话没被切过）', async () => {
    const launch = createNewPartLaunchGate()
    const dshHome = dshHomeWithBots()
    const failing = fakeFetch({ failBot: 'session-chief' })
    const first = await startNewPartForBotsOncePerLaunch({
      url: 'http://127.0.0.1:1/?token=x', dshHome, launch, fetchImpl: failing.fetchImpl, botNames: ['小道童一卦'], retryDelayMs: 0
    })
    expect(first).toEqual({ started: 0, failed: 1 })
    expect(launch.started).toBe(false)

    const retry = fakeFetch()
    const second = await startNewPartForBotsOncePerLaunch({
      url: 'http://127.0.0.1:1/?token=x', dshHome, launch, fetchImpl: retry.fetchImpl, botNames: ['小道童一卦']
    })
    expect(second).toEqual({ started: 1, failed: 0 })
  })

  it('生产路径不传 launch 也受闸（composition 就是这么调的）：同一次进程第二次 ready 不再切', async () => {
    // 重新加载模块 = 一次新启动的进程级闸，且不污染本文件其它用例。
    vi.resetModules()
    const fresh = await import('./bypassEmbedDsBotNewPart.ts')
    const dshHome = dshHomeWithBots()
    const a = fakeFetch()
    await fresh.startNewPartForBotsOncePerLaunch({
      url: 'http://127.0.0.1:1/?token=x', dshHome, fetchImpl: a.fetchImpl, botNames: ['小道童一卦']
    })
    expect(a.calls.filter((call) => call.endpoint === 'new-part')).toHaveLength(1)
    const b = fakeFetch()
    const result = await fresh.startNewPartForBotsOncePerLaunch({
      url: 'http://127.0.0.1:1/?token=x', dshHome, fetchImpl: b.fetchImpl, botNames: ['小道童一卦']
    })
    expect(result).toEqual({ started: 0, failed: 0 })
    expect(b.calls).toHaveLength(0)
  })

  it('开关关掉时 ready 一条请求都不发（接线先判开关再换段）', () => {
    const previous = process.env.MACROBAY_NEW_PART_ON_STARTUP
    process.env.MACROBAY_NEW_PART_ON_STARTUP = '0'
    try {
      const { calls, fetchImpl } = fakeFetch()
      startNewPartOnReady({ url: 'http://127.0.0.1:1/?token=x', dshHome: dshHomeWithBots(), fetchImpl })
      expect(calls).toHaveLength(0)
    } finally {
      if (previous === undefined) delete process.env.MACROBAY_NEW_PART_ON_STARTUP
      else process.env.MACROBAY_NEW_PART_ON_STARTUP = previous
    }
  })
})

describe('启动换段开关（用户 2026-12-12：先关掉才能测压缩）', () => {
  it('默认开（真机卡死后救回来）；env=0 可临时关掉测压缩', () => {
    expect(NEW_PART_ON_STARTUP).toBe(true)
    expect(newPartOnStartupEnabled({})).toBe(true)
    expect(newPartOnStartupEnabled({ MACROBAY_NEW_PART_ON_STARTUP: '0' })).toBe(false)
    expect(newPartOnStartupEnabled({ MACROBAY_NEW_PART_ON_STARTUP: '1' })).toBe(true)
  })
})

describe('祖师爷也默认启动换段（2026-12-12 用户定）', () => {
  it('启动时祖师爷被换一次段、也收到新段开场', async () => {
    const { calls, fetchImpl } = fakeFetch()
    const result = await startNewPartForBots({
      url: 'http://127.0.0.1:1/?token=x', dshHome: dshHomeWithBots(), fetchImpl,
      botNames: ['小道童一卦', '祖师爷'], openingFor: ['小道童一卦', '祖师爷']
    })
    expect(result).toEqual({ started: 2, failed: 0 })
    expect(calls.filter((call) => call.endpoint === 'new-part').map((call) => call.botId)).toEqual(['session-chief', 'session-channel'])
    expect(calls.filter((call) => call.endpoint === 'send').map((call) => call.sessionId)).toEqual(['session-chief', 'session-channel'])
  })
})

describe('名单从花名册取，不手写（用户 2026-12-12：一个不漏靠机制）', () => {
  it('不传 botNames → 花名册里每个 bot 都被换一次；开场发给每一个', async () => {
    const { calls, fetchImpl } = fakeFetch()
    const result = await startNewPartForBots({ url: 'http://127.0.0.1:1/?token=x', dshHome: dshHomeWithBots(), fetchImpl })
    expect(result).toEqual({ started: 4, failed: 0 })
    expect(calls.filter((call) => call.endpoint === 'new-part')).toHaveLength(4)
    expect(calls.filter((call) => call.endpoint === 'send')).toHaveLength(4)
  })

  it('新增一个 bot 自动被覆盖（不靠记得改名单）', async () => {
    const home = dshHomeWithBots()
    const fs = await import('node:fs')
    const file = `${home}/bot/state.json`
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as { bots: Record<string, unknown> }
    parsed.bots['session-new'] = { id: 'session-new', name: '新来的 · 角色' }
    fs.writeFileSync(file, JSON.stringify(parsed), 'utf8')
    const { calls, fetchImpl } = fakeFetch()
    const result = await startNewPartForBots({ url: 'http://127.0.0.1:1/?token=x', dshHome: home, fetchImpl })
    expect(result).toEqual({ started: 5, failed: 0 })
    expect(calls.some((call) => call.botId === 'session-new')).toBe(true)
  })
})

/** 24 只的花名册（真机就是 24：12 生肖＋祖师爷＋自检＋9 个写手/取数）。 */
function dshHomeWithManyBots(count: number): string {
  const home = mkdtempSync(join(tmpdir(), 'dsh-newpart-many-'))
  mkdirSync(join(home, 'bot'), { recursive: true })
  const bots: Record<string, unknown> = {}
  for (let i = 0; i < count; i += 1) {
    const id = `session-${String(i).padStart(2, '0')}`
    bots[id] = { id, name: `角色 ${i}` }
  }
  writeFileSync(join(home, 'bot', 'state.json'), JSON.stringify({ bots }), 'utf8')
  return home
}

/**
 * 2026-12-13 真机：24 只串行换段 12:28:45.825→12:29:38.768＝52.9 秒，其中 6.7 秒在首帧之前。
 * 这两组用例分别钉住「别抢首帧」和「一只都不少、并发有上界」。
 */
describe('换段不占首帧（2026-12-13 启动量测：24 只串行 52.9 秒）', () => {
  it('首帧之前一条请求都不发；首帧 + 2 秒后才开始换段', async () => {
    vi.useFakeTimers()
    resetRendererFirstFrameForTests()
    try {
      const { calls, fetchImpl } = fakeFetch()
      startNewPartOnReady({
        url: 'http://127.0.0.1:1/?token=x',
        dshHome: dshHomeWithBots(),
        fetchImpl,
        botNames: ['小道童一卦'],
        launch: createNewPartLaunchGate()
      })
      // 首帧还没打点：等首帧的上界 60 秒未到，一条都不许发。
      await vi.advanceTimersByTimeAsync(5_000)
      expect(calls).toHaveLength(0)

      markRendererFirstFrame()
      // 首帧之后还有一个 2 秒的错峰（挂载、IPC 订阅、一轮广播都在那一瞬）。
      await vi.advanceTimersByTimeAsync(1_999)
      expect(calls).toHaveLength(0)

      await vi.advanceTimersByTimeAsync(2)
      expect(calls.filter((call) => call.endpoint === 'new-part')).toHaveLength(1)
    } finally {
      vi.useRealTimers()
      resetRendererFirstFrameForTests()
    }
  })

  it('首帧打点丢了不等死：超时之后照常换段（等待有上界，不是不换）', async () => {
    vi.useFakeTimers()
    resetRendererFirstFrameForTests()
    try {
      const logs: string[] = []
      const { calls, fetchImpl } = fakeFetch()
      startNewPartOnReady({
        url: 'http://127.0.0.1:1/?token=x',
        dshHome: dshHomeWithBots(),
        fetchImpl,
        botNames: ['小道童一卦'],
        launch: createNewPartLaunchGate(),
        log: (event) => { logs.push(event) }
      })
      await vi.advanceTimersByTimeAsync(NEW_PART_FIRST_FRAME_TIMEOUT_MS + 2_001)
      expect(calls.filter((call) => call.endpoint === 'new-part')).toHaveLength(1)
      expect(logs).toContain('new-part-deferred')
    } finally {
      vi.useRealTimers()
      resetRendererFirstFrameForTests()
    }
  })
})

describe('换段并发有界，但一只都不少（用户 12-13：只许改成不占首帧，不许减少换段数量）', () => {
  it('第一次被拒（这一轮还没答完）→ 补一次换成，这只不算失败', async () => {
    let attempts = 0
    const fetchImpl = (async (_url: string, init?: { method?: string; body?: string }) => {
      if ((init?.method ?? 'GET') === 'GET') {
        return new Response('ok', { status: 200, headers: { 'set-cookie': 'c=1; Path=/' } })
      }
      const body = JSON.parse(String(init?.body ?? '{}')) as { endpoint?: string; payload?: { botId?: string } }
      if (body.endpoint !== 'new-part' || body.payload?.botId !== 'session-chief') {
        return new Response('{"ok":true}', { status: 200 })
      }
      attempts += 1
      // ds-bot 在这一轮还没答完时就是这样拒的：409 + bot/refused。
      return attempts === 1
        ? new Response('{"error":{"code":"bot/refused"}}', { status: 409 })
        : new Response('{"ok":true}', { status: 200 })
    }) as unknown as typeof fetch
    const logs: string[] = []
    const result = await startNewPartForBots({
      url: 'http://127.0.0.1:1/?token=x', dshHome: dshHomeWithBots(), fetchImpl,
      botNames: ['小道童一卦'], retryDelayMs: 0, log: (event) => { logs.push(event) }
    })
    expect(result).toEqual({ started: 1, failed: 0 })
    expect(attempts).toBe(2)
    expect(logs).toContain('new-part-retry')
  })

  it('24 只全部换到（一只不落），同时在飞不超过 4 只（串行是 52.9 秒那个形状）', async () => {
    const home = dshHomeWithManyBots(24)
    let inFlight = 0
    let peak = 0
    const fetchImpl = (async (_url: string, init?: { method?: string; body?: string }) => {
      if ((init?.method ?? 'GET') === 'GET') {
        return new Response('ok', { status: 200, headers: { 'set-cookie': 'c=1; Path=/' } })
      }
      const body = JSON.parse(String(init?.body ?? '{}')) as { endpoint?: string }
      if (body.endpoint !== 'new-part') return new Response('{"ok":true}', { status: 200 })
      inFlight += 1
      peak = Math.max(peak, inFlight)
      // 让这一批真的同时停在「在飞」状态里，再放行：串行实现下 peak 只可能是 1。
      await new Promise<void>((resolve) => setTimeout(resolve, 1))
      inFlight -= 1
      return new Response('{"ok":true}', { status: 200 })
    }) as unknown as typeof fetch

    const botsBefore = readBotsForRoster(home).length
    const result = await startNewPartForBots({ url: 'http://127.0.0.1:1/?token=x', dshHome: home, fetchImpl })

    expect(botsBefore).toBe(24)
    expect(result).toEqual({ started: 24, failed: 0 })
    expect(peak).toBeGreaterThan(1)
    expect(peak).toBeLessThanOrEqual(NEW_PART_CONCURRENCY)
  })
})
