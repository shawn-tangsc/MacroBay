import { describe, expect, it } from 'vitest'

import { wakeBypassBotByName, type WakeBotDeps } from './bypassEmbedWakeBot.ts'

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
    const outcome = await wakeBypassBotByName(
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
    const outcome = await wakeBypassBotByName(
      { botName: '祖师爷', text: 't', idempotencyKey: 'k' },
      depsOf([unavailableResponse()], sent)
    )
    expect(outcome).toMatchObject({ ok: false, code: 'send-http-400', attempts: 4 })
    expect(sent).toHaveLength(4)
  })

  it('bot 找不到不重试（不是暂时性问题）', async () => {
    const sent: Array<Record<string, unknown>> = []
    const outcome = await wakeBypassBotByName(
      { botName: '祖师爷', text: 't', idempotencyKey: 'k' },
      { ...depsOf([okResponse()], sent), findBotId: () => undefined }
    )
    expect(outcome).toMatchObject({ ok: false, code: 'bot-not-found', attempts: 1 })
    expect(sent).toHaveLength(0)
  })
})
