import { describe, expect, it } from 'vitest'

import { createDshBotPost } from './bypassEmbedDsBotPost.ts'

describe('DSH 握手与 POST：三条路共用一份', () => {
  it('握手失败 → 具名 auth-rejected，不返回 post', async () => {
    const poster = await createDshBotPost({
      url: 'http://127.0.0.1:5060/?token=t',
      fetchImpl: (async () => new Response('{}', { status: 431 })) as unknown as typeof fetch
    })
    expect(poster.ok).toBe(false)
    if (!poster.ok) expect(poster.kind).toBe('auth-rejected')
  })

  it('网络异常 → route-unreachable（与「凭据不对」分开）', async () => {
    const poster = await createDshBotPost({
      url: 'http://127.0.0.1:5060/?token=t',
      fetchImpl: (async () => { throw new Error('ECONNREFUSED') }) as unknown as typeof fetch
    })
    expect(poster.ok).toBe(false)
    if (!poster.ok) expect(poster.kind).toBe('route-unreachable')
  })

  it('握手通过 → POST 打到同源 /api/bot，信封是 { endpoint, payload }', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = []
    const poster = await createDshBotPost({
      url: 'http://127.0.0.1:5060/?token=t',
      fetchImpl: (async (url: string | URL, init?: RequestInit) => {
        calls.push({ url: String(url), init })
        return new Response(JSON.stringify({ ok: true }))
      }) as unknown as typeof fetch
    })
    expect(poster.ok).toBe(true)
    if (!poster.ok) return
    await poster.post('update-bot', { id: 'session-1', name: 'x' })
    expect(calls[1]?.url).toBe('http://127.0.0.1:5060/api/bot')
    expect(JSON.parse(String(calls[1]?.init?.body))).toEqual({ endpoint: 'update-bot', payload: { id: 'session-1', name: 'x' } })
  })
})
