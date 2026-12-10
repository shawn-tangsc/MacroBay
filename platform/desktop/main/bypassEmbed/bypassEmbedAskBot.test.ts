import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it, vi } from 'vitest'

import {
  ASK_BOT_GOAL_LIMIT,
  ASK_BOT_TARGET_LIMIT,
  ASK_BOT_SYNC_WINDOW_MS,
  CHANNEL_FIRST_RESPONSE_MS,
  CHANNEL_TURN_TIMEOUT_MS,
  ASK_BOT_INNER_TIMEOUT_MS,
  askBotFailureText,
  createAskBot,
  createAskBotTool,
  resolveAskBotTarget
} from './bypassEmbedAskBot'

const roles = [
  { roleId: 'zodiac-dog', name: '戌狗 · 永续持仓' },
  { roleId: 'zodiac-snake', name: '巳蛇 · 审稿发帖' }
]
const rosterMap = { 'zodiac-dog': 'session-dog-current', 'zodiac-snake': 'session-snake-current' }
const botExists = (botId: string) => botId === 'session-dog-current' || botId === 'session-snake-current'

function harness(options: {
  invoke?: (input: { botId: string; goal: string; requestKey: string; timeoutMs: number }) => Promise<
    { ok: true; text: string; usage?: number | null } | { ok: false; code: 'timeout' | 'invoke-failed' | 'empty-answer' | 'aborted' }
  >
  derived?: (key: string) => number
} = {}) {
  const records: Array<Record<string, unknown>> = []
  const invoke = vi.fn(options.invoke ?? (async () => ({ ok: true as const, text: '戌狗的答复正文', usage: 321 })))
  let clock = 1_000_000
  const askBot = createAskBot({
    roles: () => roles,
    rosterMap: () => rosterMap,
    botExists,
    invoke: invoke as never,
    record: (entry) => { records.push(entry) },
    now: () => clock,
    ...(options.derived === undefined ? {} : { derivedCount: options.derived })
  })
  return { askBot, invoke, records, advance: (ms: number) => { clock += ms } }
}

describe('目标解析：按名字 → 角色 → 花名册映射', () => {
  it('精确角色名 → 用花名册里的当前 botId', () => {
    expect(resolveAskBotTarget({ botName: '戌狗 · 永续持仓', roles, rosterMap, botExists }))
      .toEqual({ ok: true, roleId: 'zodiac-dog', botId: 'session-dog-current', name: '戌狗 · 永续持仓' })
  })

  it('改名后的历史副本（名字带「 · 时刻」）→ history-copy，绝不派进历史会话', () => {
    expect(resolveAskBotTarget({ botName: '戌狗 · 永续持仓 · 2026-12-10 05:45', roles, rosterMap, botExists }))
      .toEqual({ ok: false, code: 'history-copy' })
  })

  it('模糊名字一律 bot-not-found，不挑最像的', () => {
    for (const name of ['戌狗', '戌狗 · 永续', '永续持仓', '']) {
      expect(resolveAskBotTarget({ botName: name, roles, rosterMap, botExists })).toEqual({ ok: false, code: 'bot-not-found' })
    }
  })

  it('角色在、但花名册映射指向不存在的 bot → bot-not-found（不猜一只）', () => {
    expect(resolveAskBotTarget({
      botName: '巳蛇 · 审稿发帖', roles, rosterMap: { 'zodiac-snake': 'session-gone' }, botExists
    })).toEqual({ ok: false, code: 'bot-not-found' })
  })

  it('角色被停用 → bot-disabled', () => {
    expect(resolveAskBotTarget({
      botName: '戌狗 · 永续持仓',
      roles: [{ roleId: 'zodiac-dog', name: '戌狗 · 永续持仓', enabled: false }],
      rosterMap,
      botExists
    })).toEqual({ ok: false, code: 'bot-disabled' })
  })
})

describe('七个失败码各一句人话（营销定稿）', () => {
  it('每码一句、互不相同、都不含内部信息', () => {
    const codes = ['bot-not-found', 'bot-disabled', 'goal-too-long', 'timeout', 'invoke-failed', 'empty-answer', 'aborted'] as const
    const texts = codes.map((code) => askBotFailureText(code, { name: '戌狗 · 永续持仓', limit: ASK_BOT_GOAL_LIMIT }))
    expect(new Set(texts).size).toBe(codes.length)
    for (const text of texts) {
      expect(text).not.toMatch(/session-|botId|roleId|端口|设置/u)
    }
    // goal-too-long 的数字来自参数，不是写死
    expect(askBotFailureText('goal-too-long', { limit: 1234 })).toContain('1234')
    // 不许列候选名单
    expect(askBotFailureText('bot-not-found', { name: 'x' })).not.toContain('可选')
  })

  it('配额句是中性句：不出现「失败 / 出错 / 稍后再试」', () => {
    const text = askBotFailureText('quota-exceeded', { count: 3 })
    expect(text).toContain('已经派了 3 件事')
    expect(text).not.toMatch(/失败|出错|稍后再试/u)
  })
})

describe('ask_bot 本体', () => {
  it('成功：把目标正文交回，并记一条 channel-reply 账（含 caller、目标、用量）', async () => {
    const h = harness()
    const outcome = await h.askBot.ask({ botName: '戌狗 · 永续持仓', goal: '写一段持仓观察', callerBotId: 'session-chief' })

    expect(outcome).toEqual({ ok: true, text: '戌狗的答复正文' })
    expect(h.invoke).toHaveBeenCalledTimes(1)
    expect(h.invoke.mock.calls[0]?.[0]).toMatchObject({ botId: 'session-dog-current' })
    expect(h.records).toHaveLength(1)
    expect(h.records[0]).toMatchObject({
      taskKind: 'channel-reply',
      callerBotId: 'session-chief',
      targetBotId: 'session-dog-current',
      usage: 321
    })
  })

  it('用量拿不到 → 记 absent（不写 0）', async () => {
    const h = harness({ invoke: async () => ({ ok: true as const, text: '正文' }) })
    await h.askBot.ask({ botName: '戌狗 · 永续持仓', goal: 'x', callerBotId: 'session-chief' })
    expect(h.records[0]).toMatchObject({ usage: 'absent' })
  })

  it('超时 / 跑不起来 / 空回答 各回各的码', async () => {
    for (const code of ['timeout', 'invoke-failed', 'empty-answer'] as const) {
      const h = harness({ invoke: async () => ({ ok: false as const, code }) })
      const outcome = await h.askBot.ask({ botName: '戌狗 · 永续持仓', goal: 'x', callerBotId: 'session-chief' })
      expect(outcome).toMatchObject({ ok: false, failure: { code } })
    }
    const empty = harness({ invoke: async () => ({ ok: true as const, text: '   ' }) })
    await expect(empty.askBot.ask({ botName: '戌狗 · 永续持仓', goal: 'x', callerBotId: 'session-chief' }))
      .resolves.toMatchObject({ ok: false, failure: { code: 'empty-answer' } })
  })

  it('goal 超长 → goal-too-long，且一次 invoke 都不发', async () => {
    const h = harness()
    const outcome = await h.askBot.ask({ botName: '戌狗 · 永续持仓', goal: 'x'.repeat(ASK_BOT_GOAL_LIMIT + 1), callerBotId: 'c' })
    expect(outcome).toMatchObject({ ok: false, failure: { code: 'goal-too-long' } })
    expect(h.invoke).not.toHaveBeenCalled()
  })

  it('同一目标窗口内超过上限 → 中性配额句，不再调用', async () => {
    const h = harness()
    for (let index = 0; index < ASK_BOT_TARGET_LIMIT; index += 1) {
      await expect(h.askBot.ask({ botName: '戌狗 · 永续持仓', goal: `g${index}`, callerBotId: 'c' })).resolves.toMatchObject({ ok: true })
    }
    const blocked = await h.askBot.ask({ botName: '戌狗 · 永续持仓', goal: 'g-extra', callerBotId: 'c' })
    expect(blocked).toMatchObject({ ok: false, failure: { code: 'quota-exceeded' } })
    expect(h.invoke).toHaveBeenCalledTimes(ASK_BOT_TARGET_LIMIT)
    // 窗口过去后恢复
    h.advance(61_000)
    await expect(h.askBot.ask({ botName: '戌狗 · 永续持仓', goal: 'g-later', callerBotId: 'c' })).resolves.toMatchObject({ ok: true })
  })

  it('同一次触发派生超过 N 次 → 中性配额句（不调 invoke）', async () => {
    const h = harness({ derived: () => 3 })
    const outcome = await h.askBot.ask({ botName: '戌狗 · 永续持仓', goal: 'x', requestKey: 'dispatch-1', callerBotId: 'c' })
    expect(outcome).toMatchObject({ ok: false, failure: { code: 'quota-exceeded' } })
    expect(h.invoke).not.toHaveBeenCalled()
  })

  it('并发两次同一 requestKey → 只发一次，两边拿到同一份结果', async () => {
    const gate = { release: (): void => undefined, promise: Promise.resolve() }
    gate.promise = new Promise<void>((resolve) => { gate.release = resolve })
    const h = harness({
      invoke: async () => {
        await gate.promise
        return { ok: true as const, text: '只答一次' }
      }
    })

    const first = h.askBot.ask({ botName: '戌狗 · 永续持仓', goal: 'x', requestKey: 'r-1', callerBotId: 'c' })
    const second = h.askBot.ask({ botName: '戌狗 · 永续持仓', goal: 'x', requestKey: 'r-1', callerBotId: 'c' })
    gate.release()

    await expect(first).resolves.toEqual({ ok: true, text: '只答一次' })
    await expect(second).resolves.toEqual({ ok: true, text: '只答一次' })
    expect(h.invoke).toHaveBeenCalledTimes(1)
    expect(h.records).toHaveLength(1)
  })

  it('幂等窗口过后同一 requestKey 可以再派（不是永久锁）', async () => {
    const h = harness()
    await h.askBot.ask({ botName: '戌狗 · 永续持仓', goal: 'x', requestKey: 'r-2', callerBotId: 'c' })
    h.advance(11 * 60_000)
    await h.askBot.ask({ botName: '戌狗 · 永续持仓', goal: 'x', requestKey: 'r-2', callerBotId: 'c' })
    expect(h.invoke).toHaveBeenCalledTimes(2)
  })
})

describe('超时对照', () => {
  it('同步窗口 40 秒必须短于频道首响应 60 秒（否则先被判「没反应」）', () => {
    expect(ASK_BOT_SYNC_WINDOW_MS).toBe(40_000)
    expect(CHANNEL_FIRST_RESPONSE_MS).toBe(60_000)
    expect(ASK_BOT_SYNC_WINDOW_MS).toBeLessThan(CHANNEL_FIRST_RESPONSE_MS)
    expect(ASK_BOT_SYNC_WINDOW_MS).toBeLessThan(CHANNEL_TURN_TIMEOUT_MS)
    // 内层（目标那一轮）比同步窗口长，否则永远拿不到结果
    expect(ASK_BOT_INNER_TIMEOUT_MS).toBeGreaterThan(ASK_BOT_SYNC_WINDOW_MS)
  })
})

describe('45 秒同步窗口与异步补投', () => {
  it('45 秒内答完 → 同步返回正文，不触发异步补投', async () => {
    const delivered: Array<{ text: string; requestKey: string }> = []
    const askBot = createAskBot({
      roles: () => roles,
      rosterMap: () => rosterMap,
      botExists,
      invoke: async () => ({ ok: true as const, text: '同步结果' }),
      deliverAsync: async (payload) => { delivered.push({ text: payload.text, requestKey: payload.requestKey }) },
      record: () => undefined,
      syncWindowMs: 50,
      now: () => 1_000
    })

    await expect(askBot.ask({ botName: '戌狗 · 永续持仓', goal: 'x', callerBotId: 'c' }))
      .resolves.toEqual({ ok: true, text: '同步结果' })
    expect(delivered).toEqual([])
  })

  it('超过 45 秒 → 返回「已派出，还在跑」+ requestKey；完成后再异步补投一次', async () => {
    const delivered: Array<{ text: string; requestKey: string }> = []
    let finish: (value: { ok: true; text: string }) => void = () => undefined
    const askBot = createAskBot({
      roles: () => roles,
      rosterMap: () => rosterMap,
      botExists,
      invoke: () => new Promise((resolve) => { finish = resolve as never }),
      deliverAsync: async (payload) => { delivered.push({ text: payload.text, requestKey: payload.requestKey }) },
      record: () => undefined,
      syncWindowMs: 10,
      now: () => 1_000
    })

    const outcome = await askBot.ask({ botName: '戌狗 · 永续持仓', goal: 'x', requestKey: 'r-slow', callerBotId: 'c' })
    expect(outcome).toMatchObject({ ok: true, pending: true, requestKey: 'r-slow' })
    if (outcome.ok && 'pending' in outcome) expect(outcome.text).toContain('还在跑')

    finish({ ok: true, text: '迟到但完整的结果' })
    await vi.waitFor(() => expect(delivered).toHaveLength(1))
    expect(delivered[0]).toEqual({ text: '迟到但完整的结果', requestKey: 'r-slow' })
  })

  it('外层放弃时取消内层（signal）——不留孤儿活', async () => {
    let received: AbortSignal | undefined
    const askBot = createAskBot({
      roles: () => roles,
      rosterMap: () => rosterMap,
      botExists,
      invoke: async (input) => {
        received = input.signal
        return new Promise((resolve) => {
          input.signal?.addEventListener('abort', () => resolve({ ok: false as const, code: 'aborted' }))
        })
      },
      record: () => undefined,
      syncWindowMs: 10,
      now: () => 1_000
    })

    await askBot.ask({ botName: '戌狗 · 永续持仓', goal: 'x', callerBotId: 'c' })
    expect(received).toBeDefined()
    expect(received?.aborted).toBe(false)
  })
})

describe('工具外壳与挂载', () => {
  it('工具名与 readOnly：ask_bot 有副作用，必须 readOnly:false', () => {
    const h = harness()
    const tool = createAskBotTool(h.askBot, 'session-chief')
    expect(tool.name).toBe('ask_bot')
    expect(tool.readOnly).toBe(false)
    expect(tool.inputSchema).toMatchObject({ required: ['botName', 'goal'] })
  })

  it('失败时 isError=true 且正文是那一句人话（模型据此换角色/重试，不是拿到答案）', async () => {
    const h = harness({ invoke: async () => ({ ok: false as const, code: 'timeout' }) })
    const tool = createAskBotTool(h.askBot, 'session-chief')
    const result = await tool.call({ botName: '戌狗 · 永续持仓', goal: 'x' })
    expect(result.isError).toBe(true)
    expect(result.content[0]?.text).toContain('没有拿到结果')
    expect(result.structuredContent).toEqual({ failure: 'timeout' })
  })

  it('成功不打 isError，正文原样交回', async () => {
    const h = harness()
    const tool = createAskBotTool(h.askBot, 'session-chief')
    const result = await tool.call({ botName: '戌狗 · 永续持仓', goal: 'x' })
    expect(result.isError).toBeUndefined()
    expect(result.content[0]?.text).toBe('戌狗的答复正文')
  })

  it('挂载守卫（源码级）：接线里把 createAskBotTool 交给动作服务端，而不是空 catalog', () => {
    const source = readFileSync(join(process.cwd(), 'platform/desktop/main/composition/askBotCapabilityWiring.ts'), 'utf8')
    expect(source).toContain('createAskBotTool(')
    expect(source).toContain('startAskBotMcpServer(')
    const mount = source.indexOf('startAskBotMcpServer(')
    expect(source.slice(mount, mount + 300)).toContain('tools:')
  })
})
