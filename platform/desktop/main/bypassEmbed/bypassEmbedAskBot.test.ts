import { describe, expect, it, vi } from 'vitest'

import {
  ASK_BOT_GOAL_LIMIT,
  ASK_BOT_TARGET_LIMIT,
  ASK_BOT_TIMEOUT_MS,
  CHANNEL_TURN_TIMEOUT_MS,
  askBotFailureText,
  createAskBot,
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
    expect(h.invoke.mock.calls[0]?.[0]).toMatchObject({ botId: 'session-dog-current', timeoutMs: ASK_BOT_TIMEOUT_MS })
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
  it('ask_bot 120 秒必须短于频道一次回合的上限（300 秒）', () => {
    expect(ASK_BOT_TIMEOUT_MS).toBe(120_000)
    expect(CHANNEL_TURN_TIMEOUT_MS).toBe(300_000)
    expect(ASK_BOT_TIMEOUT_MS).toBeLessThan(CHANNEL_TURN_TIMEOUT_MS)
  })
})
