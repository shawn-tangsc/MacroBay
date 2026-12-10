import { describe, expect, it } from 'vitest'

import { readBackCapability } from './bypassEmbedAskBotCapabilityReadback'

/**
 * 回读的三种结论必须分开（2026-12-10 真机：能力项写进去了，祖师爷工具表里却没有 ask_bot）：
 *   attached → 这一项在这一只 bot 身上
 *   mount    → MCP 挂载到哪一步（ready / connecting / error / missing）
 *   unreadable → 读不到状态，**不许**写成「没挂上」
 */
function responder(body: unknown, ok = true) {
  return async () => ({ ok, status: ok ? 200 : 500, json: async () => body }) as unknown as Response
}

const NAME = 'ask-bot'

describe('能力项回读', () => {
  it('挂上了且 MCP ready → attached:true、mount:ready', async () => {
    const result = await readBackCapability(responder({
      state: { bots: [{ id: 'session-chief', capabilities: [NAME] }] },
      live: { capabilityStatuses: { 'session-chief': { [NAME]: { state: 'ready' } } } }
    }), 'session-chief', NAME)
    expect(result).toEqual({ attached: true, mount: 'ready' })
  })

  it('挂上了但 MCP 报错 → mount:error 并带原因（这就是「工具表里没有它」的形状）', async () => {
    const result = await readBackCapability(responder({
      state: { bots: [{ id: 'session-chief', capabilities: [NAME] }] },
      live: { capabilityStatuses: { 'session-chief': { [NAME]: { state: 'error', error: 'connect ECONNREFUSED' } } } }
    }), 'session-chief', NAME)
    expect(result).toEqual({ attached: true, mount: 'error', error: 'connect ECONNREFUSED' })
  })

  it('库里没有这一项 → attached:false、mount:missing（不是读不到）', async () => {
    const result = await readBackCapability(responder({
      state: { bots: [{ id: 'session-chief', capabilities: [] }] }
    }), 'session-chief', NAME)
    expect(result).toEqual({ attached: false, mount: 'missing' })
  })

  it('读不到状态 → unreadable，不许折算成 missing', async () => {
    expect(await readBackCapability(responder({}, false), 'session-chief', NAME))
      .toEqual({ attached: false, mount: 'unreadable' })
    expect(await readBackCapability(responder({ state: { bots: [] } }), 'session-chief', NAME))
      .toEqual({ attached: false, mount: 'unreadable' })
  })
})
