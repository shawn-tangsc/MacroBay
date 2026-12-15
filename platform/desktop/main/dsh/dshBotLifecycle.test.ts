import { describe, expect, it, vi } from 'vitest'

import { deleteBot, duplicateBot, rotateInstance, type DshPost } from './dshBotLifecycle'

/**
 * Bot 生命周期接线的判据（2026-12-06）：
 * 顺序  先删上一期、删不掉就停；再复制本期；再改名
 * 失败  delete 失败 → staleInstance=true（调用方停建下一期）；duplicate 失败 → 不再改名
 * 形状  `{ ok, value:{ id } }` 信封；Main Bot 不许删由服务端拒（这里只透原因）
 */

function post(map: Record<string, () => Response | Promise<Response | null>>): { post: DshPost; calls: Array<{ endpoint: string; payload: Record<string, unknown> }> } {
  const calls: Array<{ endpoint: string; payload: Record<string, unknown> }> = []
  const fn: DshPost = async (endpoint, payload) => {
    calls.push({ endpoint, payload })
    const handler = map[endpoint]
    if (handler === undefined) return new Response(JSON.stringify({ ok: true, value: {} }), { status: 200 })
    return await handler()
  }
  return { post: fn, calls }
}

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

describe('duplicate-bot', () => {
  it('信封 { ok, value:{ id } } → 返回新 botId', async () => {
    const { post: fn } = post({ 'duplicate-bot': () => json({ ok: true, value: { id: 'session-copy' } }) })
    await expect(duplicateBot(fn, 'session-template')).resolves.toEqual({ ok: true, botId: 'session-copy' })
  })

  it('没有 id → no-id（不当成功）', async () => {
    const { post: fn } = post({ 'duplicate-bot': () => json({ ok: true, value: {} }) })
    await expect(duplicateBot(fn, 'session-template')).resolves.toMatchObject({ ok: false, failure: { kind: 'no-id' } })
  })
})

describe('rotateInstance：先删上一期，删不掉就停', () => {
  it('上一期删除失败 → stage=delete-previous、staleInstance=true，且**不复制**', async () => {
    const { post: fn, calls } = post({ 'delete-bot': () => json({ ok: false, error: { message: 'Unknown Bot' } }) })
    const result = await rotateInstance({ post: fn, templateBotId: 'session-template', previousInstanceId: 'session-old', name: '卯兔·期2' })
    expect(result).toMatchObject({ ok: false, stage: 'delete-previous', staleInstance: true })
    expect(calls.some((call) => call.endpoint === 'duplicate-bot')).toBe(false)
  })

  it('顺序正确：delete → duplicate → update-bot(name)', async () => {
    const { post: fn, calls } = post({ 'duplicate-bot': () => json({ ok: true, value: { id: 'session-new' } }) })
    const result = await rotateInstance({ post: fn, templateBotId: 'session-template', previousInstanceId: 'session-old', name: '卯兔·期2' })
    expect(result).toEqual({ ok: true, botId: 'session-new', deletedPrevious: true })
    expect(calls.map((call) => call.endpoint)).toEqual(['delete-bot', 'duplicate-bot', 'update-bot'])
    expect(calls[2]?.payload).toMatchObject({ id: 'session-new', name: '卯兔·期2' })
  })

  it('没有上一期（首期）→ 不调 delete-bot', async () => {
    const { post: fn, calls } = post({ 'duplicate-bot': () => json({ ok: true, value: { id: 'session-new' } }) })
    const result = await rotateInstance({ post: fn, templateBotId: 'session-template', name: '卯兔·期1' })
    expect(result).toMatchObject({ ok: true, deletedPrevious: false })
    expect(calls.some((call) => call.endpoint === 'delete-bot')).toBe(false)
  })
})

describe('deleteBot：失败原因原样透出', () => {
  it('Main Bot 不许删 → refused，带服务端原文', async () => {
    const { post: fn } = post({
      'delete-bot': () => json({ ok: false, error: { message: 'A Main Bot cannot be deleted; remove its Main Bot role first' } })
    })
    const result = await deleteBot(fn, 'session-main')
    expect(result).toMatchObject({ ok: false, failure: { kind: 'refused' } })
    if (!result.ok) expect(result.failure.detail).toContain('Main Bot cannot be deleted')
  })

  it('401 → auth-rejected（不折成 refused）', async () => {
    const { post: fn } = post({ 'delete-bot': () => new Response('', { status: 401 }) })
    await expect(deleteBot(fn, 'x')).resolves.toMatchObject({ ok: false, failure: { kind: 'auth-rejected' } })
  })
})
