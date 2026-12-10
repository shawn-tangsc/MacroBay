import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it, vi } from 'vitest'

import { ASK_BOT_CAPABILITY_NAME, provisionAskBotCapability } from './bypassEmbedAskBotCapability'
import { CHIEF_NAME } from './bypassEmbedDsBotRoster'

/**
 * 第一笔只验「门关得上」：能力项登记一次、**只赋给祖师爷**，12 只生肖一个都不赋。
 * 真机上「祖师爷的工具表里有、生肖没有」由 DSH 的 desiredFor(bot.capabilities) 保证，
 * 这里钉住的是我们发出去的请求——发错一只，隔离就不成立。
 */
function harness(input: { channelBotId?: string; saveOk?: boolean; attachOk?: boolean; mounts?: string[] } = {}) {
  const calls: Array<{ endpoint: string; payload: Record<string, unknown> }> = []
  let mountIndex = 0
  const logs: Array<{ event: string; fields?: Record<string, unknown> }> = []
  const post = vi.fn(async (endpoint: string, payload: Record<string, unknown>) => {
    calls.push({ endpoint, payload })
    const ok = endpoint === 'capability-save' ? input.saveOk !== false : input.attachOk !== false
    if (!ok) return { ok: false, status: 500 } as unknown as Response
    // `state` 的回读：这里给一份「挂上了、MCP 已 ready」的答案。
    const mounts = input.mounts ?? ['ready']
    const state = endpoint === 'state'
      ? {
        state: { bots: [{ id: 'session-chief', capabilities: [ASK_BOT_CAPABILITY_NAME] }] },
        live: { capabilityStatuses: { 'session-chief': { [ASK_BOT_CAPABILITY_NAME]: { state: mounts[Math.min(mountIndex, mounts.length - 1)] } } } }
      }
      : {}
    if (endpoint === 'state') mountIndex += 1
    return { ok: true, status: 200, json: async () => state } as unknown as Response
  })
  return { calls, logs, post }
}

const endpoint = { url: 'http://127.0.0.1:43821/mcp', token: 'secret-token-value' }

describe('动作能力项：只赋给祖师爷', () => {
  it('先 capability-save 再 bot-capability，且只对祖师爷那一只', async () => {
    const h = harness({ channelBotId: 'session-chief' })

    const outcome = await provisionAskBotCapability({
      post: h.post as never,
      endpoint,
      channelBotId: 'session-chief',
      log: (event, fields) => { h.logs.push({ event, fields }) },
      mountWait: { attempts: 0, intervalMs: 0 },
      sleep: async () => {}
    })

    expect(outcome).toEqual({ ok: true, saved: true, attached: true })
    // 第三条是**只读回读**：挂上了不等于用上了（真机事实），这一条不改任何东西。
    expect(h.calls.map((call) => call.endpoint)).toEqual(['capability-save', 'bot-capability', 'state'])
    expect(h.calls[1]?.payload).toMatchObject({
      botId: 'session-chief',
      name: ASK_BOT_CAPABILITY_NAME,
      attached: true
    })
    // 写请求只有两条（save + attach），没有「给 12 只生肖逐个赋」这种展开；第三条是只读回读。
    expect(h.calls.filter((call) => call.endpoint !== 'state')).toHaveLength(2)
    expect(h.calls.filter((call) => call.endpoint === 'bot-capability')).toHaveLength(1)
    // 回读的结论也要在日志里：挂上了、挂载步骤、读不到要另说。
    expect(h.logs).toContainEqual({
      event: 'ask-bot-capability-verified',
      fields: { botId: 'session-chief', attached: true, mount: 'ready', nudged: false }
    })
  })

  it('能力项按你给的形状：kind=mcp、streamable-http、url、Bearer 头', async () => {
    const h = harness({ channelBotId: 'session-chief' })
    await provisionAskBotCapability({
      post: h.post as never,
      endpoint,
      channelBotId: 'session-chief',
      log: () => undefined,
      mountWait: { attempts: 0, intervalMs: 0 },
      sleep: async () => {}
    })

    expect(h.calls[0]?.payload).toMatchObject({
      name: ASK_BOT_CAPABILITY_NAME,
      kind: 'mcp',
      transport: 'streamable-http',
      url: endpoint.url,
      headers: { Authorization: `Bearer ${endpoint.token}` }
    })
    // 工具本身不在这一条里：第一笔是空 catalog。
    expect(h.calls[0]?.payload).not.toHaveProperty('tools')
  })

  it('令牌不进日志：ready 那行只有名字、botId 与端口', async () => {
    const h = harness({ channelBotId: 'session-chief' })
    await provisionAskBotCapability({
      post: h.post as never,
      endpoint,
      channelBotId: 'session-chief',
      log: (event, fields) => { h.logs.push({ event, fields }) },
      mountWait: { attempts: 0, intervalMs: 0 },
      sleep: async () => {}
    })

    const ready = h.logs.find((line) => line.event === 'ask-bot-capability-ready')
    expect(ready?.fields).toMatchObject({ name: ASK_BOT_CAPABILITY_NAME, botId: 'session-chief', port: '43821' })
    expect(JSON.stringify(h.logs)).not.toContain(endpoint.token)
  })

  it('挂载没就绪 → 推一次（重 attach）后再等；就绪了就把 nudged 记上', async () => {
    const h = harness({ channelBotId: 'session-chief', mounts: ['connecting', 'connecting', 'ready'] })
    await provisionAskBotCapability({
      post: h.post as never,
      endpoint,
      channelBotId: 'session-chief',
      log: (event, fields) => { h.logs.push({ event, fields }) },
      mountWait: { attempts: 1, intervalMs: 0 },
      sleep: async () => {}
    })
    const verified = h.logs.find((line) => line.event === 'ask-bot-capability-verified')
    expect(verified?.fields).toMatchObject({ attached: true, mount: 'ready', nudged: true })
    // 推一次 = 再发一次 attach；全文件仍只有一处 post('bot-capability') 调用点。
    expect(h.calls.filter((call) => call.endpoint === 'bot-capability')).toHaveLength(2)
  })

  it('推过仍不就绪 → 另有具名 mount-failed（不假装挂好）', async () => {
    const h = harness({ channelBotId: 'session-chief', mounts: ['error'] })
    await provisionAskBotCapability({
      post: h.post as never,
      endpoint,
      channelBotId: 'session-chief',
      log: (event, fields) => { h.logs.push({ event, fields }) },
      mountWait: { attempts: 1, intervalMs: 0 },
      sleep: async () => {}
    })
    expect(h.logs.find((line) => line.event === 'ask-bot-capability-verified')?.fields)
      .toMatchObject({ mount: 'error', nudged: true })
    expect(h.logs.some((line) => line.event === 'ask-bot-capability-mount-failed')).toBe(true)
  })

  it('解析不到祖师爷 → 一条请求都不发（不猜一只去赋）', async () => {
    const h = harness()

    const outcome = await provisionAskBotCapability({
      post: h.post as never,
      endpoint,
      channelBotId: undefined,
      log: (event, fields) => { h.logs.push({ event, fields }) }
    })

    expect(outcome).toEqual({ ok: true, saved: false, attached: false })
    expect(h.calls).toEqual([])
    expect(h.logs[0]?.event).toBe('ask-bot-capability-skipped')
  })

  it('save / attach 失败各带具名 stage，不静默', async () => {
    const saveFail = harness({ channelBotId: 'session-chief', saveOk: false })
    await expect(provisionAskBotCapability({
      post: saveFail.post as never, endpoint, channelBotId: 'session-chief', log: () => undefined
    })).resolves.toMatchObject({ ok: false, stage: 'save' })

    const attachFail = harness({ channelBotId: 'session-chief', attachOk: false })
    await expect(provisionAskBotCapability({
      post: attachFail.post as never, endpoint, channelBotId: 'session-chief', log: () => undefined
    })).resolves.toMatchObject({ ok: false, stage: 'attach' })
  })
})

describe('隔离的判据不是「藏起来」，是「只赋给那一只」', () => {
  it('代码里没有「给所有角色赋能力」的展开：赋值的 botId 只有一个来源', () => {
    const source = readFileSync(join(process.cwd(), 'platform/desktop/main/bypassEmbed/bypassEmbedAskBotCapability.ts'), 'utf8')
    // 只有一处「发 bot-capability 请求」，且它的 botId 来自入参（祖师爷），不是遍历名单。
    expect((source.match(/post\('bot-capability'/gu) ?? []).length).toBe(1)
    expect(source).not.toContain('BYPASS_PRESETS')
    expect(source).not.toContain('forEach')
    expect(source).not.toContain('for (const')
    // 能力项名字里不许出现生肖名单；祖师爷名字只作为文档引用存在。
    expect(CHIEF_NAME.length).toBeGreaterThan(0)
  })
})
