import { describe, expect, it, vi } from 'vitest'

import {
  ENABLED_ROSTER_IDS,
  buildRosterInstructions,
  buildRosterPlans,
  ensureDsBotRoster
} from './bypassEmbedDsBotRoster'
import { BYPASS_DATA_GUARD } from './bypassEmbedPresets'

/**
 * 这一笔的判据都在这里：走真路径、幂等、三种失败分开、**没有会话目录就不算成功**。
 * 真启动 E2E 是下一笔（本轮明确不 spawn 子进程）。
 */

const URL_WITH_TOKEN = 'http://127.0.0.1:5000/?token=tok'

function handshakeOk(): Response {
  return new Response(null, { status: 303, headers: { 'set-cookie': 'dsh-session=abc; Path=/; HttpOnly' } })
}

function created(id: string): Response {
  return new Response(JSON.stringify({ ok: true, value: { id } }), { status: 200, headers: { 'content-type': 'application/json' } })
}

function refused(message: string): Response {
  return new Response(JSON.stringify({ ok: false, error: { message } }), { status: 200 })
}

const plans = buildRosterPlans({ sharedWriting: '共用写法段落' })

describe('角色清单：这一轮只放一个', () => {
  it('只启用宏观事件分析师（其余两条等这一条真机验过再加）', () => {
    expect(ENABLED_ROSTER_IDS).toEqual(['macro-event-analyst'])
    expect(plans.map((plan) => plan.id)).toEqual(['macro-event-analyst'])
    expect(plans[0]!.name).toBe('宏观事件分析师')
    expect(plans[0]!.model).toBe('deepseek-official/deepseek-flash')
  })

  it('人设文本 = 护栏 + 角色 instructions + 共用写法（三段都来自已有来源）', () => {
    const text = buildRosterInstructions({ persona: '角色人设原文', sharedWriting: '共用写法段落' })
    expect(text.startsWith(BYPASS_DATA_GUARD)).toBe(true)
    expect(text).toContain('角色人设原文')
    expect(text).toContain('共用写法段落')
    expect(plans[0]!.instructions).toContain(BYPASS_DATA_GUARD)
    expect(plans[0]!.instructions).toContain('共用写法段落')
  })
})

describe('建角色：成功路径', () => {
  it('先握手拿 cookie，再 create-bot，返回 id 且有会话目录才算成功', async () => {
    const calls: string[] = []
    const fetchImpl = vi.fn(async (input: string | URL, init?: RequestInit) => {
      const url = String(input)
      calls.push(`${init?.method ?? 'GET'} ${url}`)
      if (url.includes('token=')) return handshakeOk()
      const body = JSON.parse(String(init?.body)) as { endpoint: string; payload: { name: string; model: string; instructions: string } }
      expect(body.endpoint).toBe('create-bot')
      expect(body.payload.name).toBe('宏观事件分析师')
      expect(body.payload.instructions).toContain(BYPASS_DATA_GUARD)
      // cookie 必须带上
      expect(String((init?.headers as Record<string, string>).cookie)).toContain('dsh-session=abc')
      return created('session-real-1')
    }) as unknown as typeof fetch

    const outcome = await ensureDsBotRoster({
      url: URL_WITH_TOKEN,
      plans,
      existingNames: [],
      fetchImpl,
      sessionExists: (id) => id === 'session-real-1'
    })
    expect(outcome.failure).toBeUndefined()
    expect(outcome.created).toEqual([{ id: 'macro-event-analyst', botId: 'session-real-1' }])
    expect(calls).toEqual(['GET http://127.0.0.1:5000/?token=tok', 'POST http://127.0.0.1:5000/api/bot'])
  })

  it('已有同名角色 → 一条请求都不发（幂等）', async () => {
    const fetchImpl = vi.fn() as unknown as typeof fetch
    const outcome = await ensureDsBotRoster({
      url: URL_WITH_TOKEN,
      plans,
      existingNames: ['宏观事件分析师'],
      fetchImpl,
      sessionExists: () => true
    })
    expect(outcome.created).toEqual([])
    expect(outcome.skipped).toEqual(['macro-event-analyst'])
    expect(fetchImpl).not.toHaveBeenCalled()
  })
})

describe('建角色：三种失败分开，且失败就停手', () => {
  it('握手失败（拿不到 cookie）→ auth-rejected', async () => {
    const outcome = await ensureDsBotRoster({
      url: URL_WITH_TOKEN,
      plans,
      existingNames: [],
      fetchImpl: (async () => new Response(null, { status: 200 })) as unknown as typeof fetch,
      sessionExists: () => true
    })
    expect(outcome.failure?.kind).toBe('auth-rejected')
    expect(outcome.created).toEqual([])
  })

  it('握手请求本身抛错 → route-unreachable', async () => {
    const outcome = await ensureDsBotRoster({
      url: URL_WITH_TOKEN,
      plans,
      existingNames: [],
      fetchImpl: (async () => { throw new Error('ECONNREFUSED') }) as unknown as typeof fetch,
      sessionExists: () => true
    })
    expect(outcome.failure?.kind).toBe('route-unreachable')
    expect(outcome.failure?.detail).toContain('ECONNREFUSED')
  })

  it('create-bot 返回 401 → auth-rejected', async () => {
    const outcome = await ensureDsBotRoster({
      url: URL_WITH_TOKEN,
      plans,
      existingNames: [],
      fetchImpl: (async (input: string | URL, init?: RequestInit) => (
        init?.method === 'POST' ? new Response(null, { status: 401 }) : handshakeOk()
      )) as unknown as typeof fetch,
      sessionExists: () => true
    })
    expect(outcome.failure?.kind).toBe('auth-rejected')
  })

  it('create-bot 返回 ok:false → create-failed，带上它的原话', async () => {
    const outcome = await ensureDsBotRoster({
      url: URL_WITH_TOKEN,
      plans,
      existingNames: [],
      fetchImpl: (async (input: string | URL, init?: RequestInit) => (
        init?.method === 'POST' ? refused('The agent preset cannot be used') : handshakeOk()
      )) as unknown as typeof fetch,
      sessionExists: () => true
    })
    expect(outcome.failure?.kind).toBe('create-failed')
    expect(outcome.failure?.detail).toContain('cannot be used')
  })

  it('建出来了但没有会话目录 → session-missing（看得见点不开的那种，不算成功）', async () => {
    const outcome = await ensureDsBotRoster({
      url: URL_WITH_TOKEN,
      plans,
      existingNames: [],
      fetchImpl: (async (input: string | URL, init?: RequestInit) => (
        init?.method === 'POST' ? created('session-ghost') : handshakeOk()
      )) as unknown as typeof fetch,
      sessionExists: () => false
    })
    expect(outcome.failure?.kind).toBe('session-missing')
    expect(outcome.created).toEqual([])
  })
})
