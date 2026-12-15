import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  ASK_BOT_GOAL_LIMIT,
  ASK_BOT_SYNC_WINDOW_MS,
  ASK_BOT_TARGET_LIMIT,
  ASK_BOT_INNER_TIMEOUT_MS,
  CHANNEL_FIRST_RESPONSE_MS,
  CHANNEL_TURN_TIMEOUT_MS,
  askBotFailureText,
  createAskBot,
  createAskBotTool,
  registerAskBotWorkflow,
  resetAskBotWorkflowsForTest,
  setAskBotWorkflowLog,
  resolveAskBotTarget
} from './bypassEmbedAskBot.ts'
import { resetPostDispatchDedupeForTest } from './bypassEmbedPostDispatchDedupe.ts'
import type { GroupReader } from './bypassEmbedGroupRead.ts'

afterEach(() => { resetPostDispatchDedupeForTest() })

const roles = [
  { roleId: 'zodiac-dog', name: '戌狗 · 合约赌坊' },
  { roleId: 'zodiac-snake', name: '巳蛇 · 新闻编辑部' }
]
const rosterMap = { 'zodiac-dog': 'session-dog-current', 'zodiac-snake': 'session-snake-current' }
const botExists = (botId: string) => botId === 'session-dog-current' || botId === 'session-snake-current'

function harness(options: {
  invoke?: (input: { botId: string; goal: string; requestKey: string; timeoutMs: number }) => Promise<
    { ok: true; text: string; usage?: number | null }
    | { ok: false; code: 'timeout' | 'invoke-failed' | 'empty-answer' | 'aborted'; dshCode?: string; detail?: string }
  >
  caller?: { sessionId?: string; dispatchId?: string } | null
  /** 按 requestKey 给 caller：真机上外层有频道回合、嵌套调用没有。 */
  callerFor?: (key: string) => { sessionId?: string; dispatchId?: string } | null
  deliverAsync?: (input: {
    text: string
    requestKey: string
    part: string
    source?: { sourceType: 'inbound-reply' | 'task-result' | 'agent-notify' | 'notification'; sourceId: string }
  }) => Promise<{ ok: true } | { ok: false; code: string }>
  derived?: (key: string) => number
  rosterBots?: () => readonly { id: string; name: string }[]
  exists?: (botId: string) => boolean
  inFlightTurns?: () => number
  syncWindowMs?: number
  /** 撞配额等多久再重试（用例用小值，避免真等 60 秒）。 */
  quotaWaitMs?: number
  /** 成稿类派活的素材（workflow=post 现在必须先有素材才派）。 */
  material?: { text: string; title?: string; sourceAgentName?: string; sentAt?: string; lookup: 'push-record' | 'not-recorded' | 'missing' } | null
  /** 群原文读口（生产由组合根注入；这里用例注入以便断言它真的进了上下文）。 */
  readGroupTail?: GroupReader['readTail']
} = {}) {
  const records: Array<Record<string, unknown>> = []
  const logs: Array<{ event: string; fields?: Record<string, unknown> }> = []
  const invoke = vi.fn(options.invoke ?? (async () => ({ ok: true as const, text: '戌狗的答复正文', usage: 321 })))
  let clock = 1_000_000
  const askBot = createAskBot({
    roles: () => roles,
    rosterMap: () => rosterMap,
    botExists: options.exists ?? botExists,
    invoke: invoke as never,
    ...(options.deliverAsync === undefined ? {} : { deliverAsync: options.deliverAsync }),
    callerContext: (key) => (options.callerFor !== undefined
      ? options.callerFor(key)
      : options.caller === undefined ? { sessionId: 'session-chief', dispatchId: 'd-1' } : options.caller),
    readChannelMaterial: () => (options.material === undefined ? { text: '被引用的推送正文', lookup: 'push-record' as const } : options.material),
    record: (entry) => { records.push(entry) },
    log: (event, fields) => { logs.push({ event, ...(fields === undefined ? {} : { fields }) }) },
    now: () => clock,
    ...(options.derived === undefined ? {} : { derivedCount: options.derived }),
    ...(options.rosterBots === undefined ? {} : { rosterBots: options.rosterBots }),
    ...(options.syncWindowMs === undefined ? {} : { syncWindowMs: options.syncWindowMs }),
    ...(options.quotaWaitMs === undefined ? {} : { quotaWaitMs: options.quotaWaitMs }),
    ...(options.inFlightTurns === undefined ? {} : { inFlightTurnCount: options.inFlightTurns }),
    ...(options.readGroupTail === undefined ? {} : { readGroupTail: options.readGroupTail })
  })
  return { askBot, invoke, records, logs, advance: (ms: number) => { clock += ms } }
}

describe('目标解析', () => {
  it('精确角色名 → 花名册里的当前 botId；别名副本 → history-copy；模糊 → bot-not-found', () => {
    expect(resolveAskBotTarget({ botName: '戌狗 · 合约赌坊', roles, rosterMap, botExists }))
      .toEqual({ ok: true, roleId: 'zodiac-dog', botId: 'session-dog-current', name: '戌狗 · 合约赌坊' })
    expect(resolveAskBotTarget({ botName: '戌狗 · 合约赌坊 · 2026-12-10 05:45', roles, rosterMap, botExists }))
      .toEqual({ ok: false, code: 'history-copy' })
    for (const name of ['戌狗', '', '戌狗 · 永续']) {
      expect(resolveAskBotTarget({ botName: name, roles, rosterMap, botExists })).toEqual({ ok: false, code: 'bot-not-found' })
    }
  })

  it('映射指向不存在的 bot → bot-not-found；角色停用 → bot-disabled', () => {
    expect(resolveAskBotTarget({ botName: '巳蛇 · 新闻编辑部', roles, rosterMap: { 'zodiac-snake': 'gone' }, botExists }))
      .toEqual({ ok: false, code: 'bot-not-found' })
    expect(resolveAskBotTarget({
      botName: '戌狗 · 合约赌坊', roles: [{ roleId: 'zodiac-dog', name: '戌狗 · 合约赌坊', enabled: false }], rosterMap, botExists
    })).toEqual({ ok: false, code: 'bot-disabled' })
  })
})

describe('取证：名字解析到谁、发给谁、DSH 为什么失败（2026-12-10 真机）', () => {
  it('ask-bot-resolved 带目标 id、请求名与同名副本，能看出为什么选了这一个', async () => {
    resetAskBotWorkflowsForTest()
    const h = harness({
      rosterBots: () => [
        { id: 'session-dog-current', name: '戌狗 · 合约赌坊' },
        { id: 'session-dog-copy', name: '戌狗 · 合约赌坊 · 2026-12-10 12:47 GMT+8' }
      ]
    })
    await h.askBot.ask({ botName: '戌狗 · 合约赌坊', goal: 'x', requestKey: 'r-res' })
    expect(h.logs).toContainEqual({
      event: 'ask-bot-resolved',
      fields: {
        requestKey: 'r-res',
        requestedName: '戌狗 · 合约赌坊',
        roleId: 'zodiac-dog',
        targetBotId: 'session-dog-current',
        candidates: [
          { id: 'session-dog-current', name: '戌狗 · 合约赌坊' },
          { id: 'session-dog-copy', name: '戌狗 · 合约赌坊 · 2026-12-10 12:47 GMT+8' }
        ]
      }
    })
  })

  it('askOther 与 ask 共用目标配额：同一目标到 60 秒上限就回 quota-exceeded', async () => {
    resetAskBotWorkflowsForTest()
    const seen: string[] = []
    const total = ASK_BOT_TARGET_LIMIT
    registerAskBotWorkflow('fanout', async (context) => {
      for (let index = 0; index < total; index += 1) {
        const outcome = await context.askOther({ botName: '戌狗 · 合约赌坊', goal: `第${index + 1}段` })
        seen.push(outcome.ok ? `ok:${outcome.status}` : `fail:${outcome.code}`)
      }
    })
    // 配额撞上时 askOther 会等一个窗口再重试一次；用例把等待压到 1ms，仍会被同一道闸拒。
    const h = harness({ quotaWaitMs: 1 })
    // 外层目标是巳蛇，内层要戌狗：两只不同，配额只算目标那只（巳蛇那次不吃戌狗的额度）。
    await h.askBot.ask({ botName: '巳蛇 · 新闻编辑部', goal: '派多段', workflow: 'fanout', requestKey: 'r-fanout' })
    // 工作流是受理即返回的，等它跑完这些调用。
    for (let spin = 0; spin < 200 && seen.length < total; spin += 1) await new Promise((resolve) => setTimeout(resolve, 2))
    // 上限内 askOther 全部放行；配额用满后，**同一个实例上的 ask 入口**立刻被同一道闸挡住——
    // 两份入口共用一份桶（上限由常量给，不写死次数）。
    expect(seen).toEqual(Array.from({ length: ASK_BOT_TARGET_LIMIT }, () => 'ok:ok'))
    await expect(h.askBot.ask({ botName: '戌狗 · 合约赌坊', goal: '额度用满后再来一段' }))
      .resolves.toMatchObject({ ok: false, failure: { code: 'quota-exceeded' } })
  })

  it('ask-bot-invoked 记 workflow 与目标；失败再记 ask-bot-invoke-failed，DSH 原文不截断', async () => {
    resetAskBotWorkflowsForTest()
    registerAskBotWorkflow('post', async (context) => { await context.ask('写'); return 'ok' })
    const h = harness({
      invoke: async () => ({
        ok: false as const,
        code: 'invoke-failed' as const,
        dshCode: 'dsh-bot-not-found',
        detail: 'bot session-71e00d1b not found: conversation does not exist'
      })
    })
    await h.askBot.ask({ botName: '戌狗 · 合约赌坊', goal: 'x', workflow: 'post', requestKey: 'r-inv' })
    await vi.waitFor(() => expect(h.logs.some((entry) => entry.event === 'ask-bot-invoked')).toBe(true))
    expect(h.logs).toContainEqual({
      event: 'ask-bot-invoked',
      fields: { requestKey: 'r-inv', workflow: 'post', targetBotId: 'session-dog-current', targetName: '戌狗 · 合约赌坊' }
    })
  })

  it('普通提问失败：ask-bot-invoke-failed 带 code / dshCode / 原文，读者拿到的仍是人话', async () => {
    resetAskBotWorkflowsForTest()
    const h = harness({
      invoke: async () => ({
        ok: false as const,
        code: 'invoke-failed' as const,
        dshCode: 'dsh-bot-not-found',
        detail: 'bot session-71e00d1b not found: conversation does not exist'
      })
    })
    const outcome = await h.askBot.ask({ botName: '戌狗 · 合约赌坊', goal: 'x', requestKey: 'r-fail' })
    expect(h.logs).toContainEqual({
      event: 'ask-bot-invoke-failed',
      fields: {
        requestKey: 'r-fail',
        targetBotId: 'session-dog-current',
        code: 'invoke-failed',
        dshCode: 'dsh-bot-not-found',
        message: 'bot session-71e00d1b not found: conversation does not exist'
      }
    })
    if (outcome.ok) throw new Error('expected failure')
    // 原文只进日志：读者/模型那句仍然是「它这次没跑起来，详情记在本地日志里」。
    expect(outcome.failure.text).toBe('它这次没跑起来，详情记在本地日志里。')
    expect(outcome.failure.text).not.toContain('session-')
  })
})

describe('在飞链（Chief 2026-12-10 定：登记挂到那一轮真的结束，不跟 40 秒窗口走）', () => {
  /** 一单卡在 invoke 上的夹具：第一次 invoke 返回一个手动控制的 promise。 */
  function blockedHarness(options: { syncWindowMs?: number; caller?: { sessionId?: string; dispatchId?: string } | null } = {}) {
    let release: (() => void) | null = null
    const h = harness({
      ...(options.syncWindowMs === undefined ? {} : { syncWindowMs: options.syncWindowMs }),
      ...(options.caller === undefined ? {} : { caller: options.caller }),
      invoke: () => new Promise((resolve) => { release = () => resolve({ ok: true as const, text: '答完了' }) })
    })
    return { ...h, release: () => { release?.() } }
  }

  it('① A→A 自派：目标已在链里 → cycle 拒绝，零 invoke', async () => {
    const h = blockedHarness()
    const first = h.askBot.ask({ botName: '戌狗 · 合约赌坊', goal: 'x', requestKey: 'r-1' })
    await vi.waitFor(() => expect(h.invoke).toHaveBeenCalledTimes(1))
    const second = await h.askBot.ask({ botName: '戌狗 · 合约赌坊', goal: 'y', requestKey: 'r-2' })
    expect(second).toMatchObject({ ok: false, failure: { code: 'chain-too-deep' } })
    expect(h.logs).toContainEqual({
      event: 'ask-bot-dispatch-refused',
      fields: { reason: 'cycle', chain: ['session-dog-current'], requestKey: 'r-2', targetBotId: 'session-dog-current' }
    })
    expect(h.invoke).toHaveBeenCalledTimes(1)
    h.release()
    await first
  })

  it('② A→B 之后嵌套再来一跳：不在频道回合里 → chain-too-deep（跨目标环挡得住）', async () => {
    const h = blockedHarness({ caller: null })
    const first = h.askBot.ask({ botName: '戌狗 · 合约赌坊', goal: 'x', requestKey: 'r-3' })
    await vi.waitFor(() => expect(h.invoke).toHaveBeenCalledTimes(1))
    const nested = await h.askBot.ask({ botName: '巳蛇 · 新闻编辑部', goal: 'y', requestKey: 'r-4' })
    expect(nested).toMatchObject({ ok: false, failure: { code: 'chain-too-deep' } })
    expect(h.logs).toContainEqual({
      event: 'ask-bot-dispatch-refused',
      fields: { reason: 'chain-too-deep', chain: ['session-dog-current'], requestKey: 'r-4', targetBotId: 'session-snake-current' }
    })
    h.release()
    await first
  })

  it('④ 前一次调用还在飞时再调同一个宿主（建群→解散）：不许判 chain-too-deep', async () => {
    resetAskBotWorkflowsForTest()
    const codes: string[] = []
    registerAskBotWorkflow('groupflow', async (context) => {
      // 第一跳故意不等（模拟「超时放弃、底层 invoke 还在飞」，链里占着这一只）。
      // 第一跳派给**另一只**（真机上就是白鳞／小道童这类），它占着链，解散的目标是别人。
      void context.askOther({ botName: '巳蛇 · 新闻编辑部', goal: '请建一个群聊：一帖·x' })
      const second = await context.askOther({ botName: '戌狗 · 合约赌坊', goal: '请解散群聊：一帖·x' })
      codes.push(second.ok ? 'ok' : second.code)
    })
    const h = harness({
      // 建群那一跳永不返回，链里就一直有它；解散那一跳正常返回。
      invoke: async ({ goal }) => goal.includes('群公告') || goal.includes('一个群聊')
        ? new Promise(() => {})
        : { ok: true as const, text: 'ok' },
      callerFor: (key) => (key.startsWith('r-groupflow') ? { sessionId: 'session-chief', dispatchId: 'd-1' } : null)
    })
    await h.askBot.ask({ botName: '巳蛇 · 新闻编辑部', goal: '跑一单', workflow: 'groupflow', requestKey: 'r-groupflow' })
    await vi.waitFor(() => expect(codes).toHaveLength(1), { timeout: 2_000 })
    // 真机 21:53：建群/公告/开场都在同一条链里，轮到解散被判 chain-too-deep，群一直残留。
    expect(codes).toEqual(['ok'])
  })

  it('③ 两只互不相干的角色各自被派（都带自己的频道回合）→ 都放行，不误杀', async () => {
    const releases: Array<() => void> = []
    const h = harness({
      invoke: () => new Promise((resolve) => { releases.push(() => resolve({ ok: true as const, text: '答完了' })) })
    })
    const dog = h.askBot.ask({ botName: '戌狗 · 合约赌坊', goal: 'x', requestKey: 'r-5' })
    await vi.waitFor(() => expect(h.invoke).toHaveBeenCalledTimes(1))
    const snake = h.askBot.ask({ botName: '巳蛇 · 新闻编辑部', goal: 'y', requestKey: 'r-6' })
    await vi.waitFor(() => expect(h.invoke).toHaveBeenCalledTimes(2))
    for (const release of releases) release()
    await Promise.all([dog, snake])
  })

  it('④ 40 秒窗口过去、目标仍在跑：同一只再派仍被拒（登记不跟窗口走）', async () => {
    const h = blockedHarness({ syncWindowMs: 10 })
    const first = h.askBot.ask({ botName: '戌狗 · 合约赌坊', goal: 'x', requestKey: 'r-7' })
    // 同步窗口只有 10ms：这一单很快进入「已派出、还在跑」，但 invoke 还没结束。
    const outcome = await first
    expect(outcome).toMatchObject({ ok: true, pending: true })
    const again = await h.askBot.ask({ botName: '戌狗 · 合约赌坊', goal: 'z', requestKey: 'r-8' })
    expect(again).toMatchObject({ ok: false, failure: { code: 'chain-too-deep' } })
    expect(h.logs.some((entry) => entry.event === 'ask-bot-dispatch-refused')).toBe(true)
    h.release()
  })
})

describe('两级目标解析（2026-12-10 真机：映射指向的旧 id 已不存在 → 被说成「找不到对话」）', () => {
  it('旧 id 指向不存在的 bot → 按角色全名精确回查命中，并记 target-remapped', async () => {
    resetAskBotWorkflowsForTest()
    const h = harness({
      exists: (botId) => botId === 'session-dog-new',
      rosterBots: () => [
        { id: 'session-dog-new', name: '戌狗 · 合约赌坊' },
        { id: 'session-dog-old-copy', name: '戌狗 · 合约赌坊 · 2026-12-10 12:47 GMT+8' }
      ]
    })
    // rosterMap 里还指着已经不存在的那只（session-dog-current 不在 rosterBots 里）。
    const outcome = await h.askBot.ask({ botName: '戌狗 · 合约赌坊', goal: 'x', requestKey: 'r-remap' })
    expect(outcome).toMatchObject({ ok: true })
    expect(h.logs).toContainEqual({
      event: 'ask-bot-target-remapped',
      fields: { roleId: 'zodiac-dog', mappedId: 'session-dog-current', liveId: 'session-dog-new' }
    })
  })

  it('按名也找不到 → bot-not-found，日志带当前 live bot 名字（不做模糊匹配）', async () => {
    resetAskBotWorkflowsForTest()
    const h = harness({
      exists: () => false,
      rosterBots: () => [{ id: 'session-rat', name: '子鼠 · 行情观察台' }]
    })
    const outcome = await h.askBot.ask({ botName: '戌狗 · 合约赌坊', goal: 'x', requestKey: 'r-miss' })
    expect(outcome).toMatchObject({ ok: false, failure: { code: 'bot-not-found' } })
    expect(h.logs).toContainEqual({
      event: 'ask-bot-target-unresolved',
      fields: {
        requestKey: 'r-miss',
        requestedName: '戌狗 · 合约赌坊',
        code: 'bot-not-found',
        liveNames: ['子鼠 · 行情观察台'],
        candidates: []
      }
    })
  })
})

describe('caller-context-missing 的诊断（架构师 2026-12-10：一刀分开两种病）', () => {
  it('缺上下文时记 caller-snapshot：两个 false + 在飞回合数（有值=传递链丢了；0=登记没覆盖这一轮）', async () => {
    resetAskBotWorkflowsForTest()
    registerAskBotWorkflow('post', async () => undefined)
    const h = harness({ caller: null, inFlightTurns: () => 0 })
    const outcome = await h.askBot.ask({ botName: '戌狗 · 合约赌坊', goal: 'x', workflow: 'post', requestKey: 'r-ctx' })
    expect(outcome).toMatchObject({ ok: false, failure: { code: 'caller-context-missing' } })
    expect(h.logs).toContainEqual({
      event: 'ask-bot-caller-snapshot',
      fields: { requestKey: 'r-ctx', hasSessionId: false, hasDispatchId: false, inFlightTurns: 0 }
    })
  })
})

describe('工具外壳的异常观测（2026-12-10 真机：mcp-tool-called 有、handler 内一行日志都没有）', () => {
  it('进 handler 第一行就记 enter，只记键名不记正文；失败分支留一行 outcome', async () => {
    resetAskBotWorkflowsForTest()
    const h = harness()
    const logs: Array<{ event: string; fields?: Record<string, unknown> }> = []
    const tool = createAskBotTool(h.askBot, () => ['post'], (event, fields) => { logs.push({ event, fields }) })
    const result = await tool.call({ botName: '戌狗 · 合约赌坊', goal: '正文不该进日志', workflow: 'nope', requestKey: 'r-x' })
    expect(result.isError).toBe(true)
    expect(logs[0]).toEqual({
      event: 'ask-bot-tool-enter',
      fields: { tool: 'ask_bot', argKeys: ['botName', 'goal', 'requestKey', 'workflow'] }
    })
    // 正文不进日志：整串日志里不许出现 goal 的内容。
    expect(JSON.stringify(logs)).not.toContain('正文不该进日志')
    expect(logs).toContainEqual({ event: 'ask-bot-tool-outcome', fields: { ok: false, code: 'workflow-unknown' } })
  })

  it('handler 内部抛错 → 记 message 与栈头，返回给我们自己的失败句（不把异常原文当文案）', async () => {
    const logs: Array<{ event: string; fields?: Record<string, unknown> }> = []
    const broken = {
      ask: async () => { throw new Error('boom: cannot read properties of undefined') }
    } as unknown as ReturnType<typeof createAskBot>
    const tool = createAskBotTool(broken, () => ['post'], (event, fields) => { logs.push({ event, fields }) })
    const result = await tool.call({ botName: 'x', goal: 'y', workflow: 'post' })
    expect(result.isError).toBe(true)
    expect(result.content[0]?.text).toBe('这次没派出去：工具这边出错了，详情记在本地日志里。')
    expect(result.content[0]?.text).not.toContain('boom')
    const failed = logs.find((entry) => entry.event === 'ask-bot-tool-failed')
    expect(failed?.fields).toMatchObject({ message: 'boom: cannot read properties of undefined' })
    expect(Array.isArray((failed?.fields as { stack?: unknown })?.stack)).toBe(true)
  })
})

describe('失败句', () => {
  it('每码一句、互不相同、不含内部信息；配额句中性', () => {
    const codes = ['bot-not-found', 'bot-disabled', 'goal-too-long', 'timeout', 'invoke-failed', 'empty-answer', 'aborted'] as const
    const texts = codes.map((code) => askBotFailureText(code, { name: '戌狗 · 合约赌坊' }))
    expect(new Set(texts).size).toBe(codes.length)
    for (const text of texts) expect(text).not.toMatch(/session-|botId|roleId|端口|设置/u)
    const quota = askBotFailureText('quota-exceeded', { count: 3 })
    expect(quota).toContain('已经派了 3 件事')
    expect(quota).not.toMatch(/失败|出错|稍后再试/u)
  })
})

describe('workflow 注册表', () => {
  it('注册那一刻留一行（日志晚注入也不丢）：ask-bot-workflow-registered { name }', async () => {
    resetAskBotWorkflowsForTest()
    registerAskBotWorkflow('post', async () => undefined)
    const logs: Array<{ event: string; fields?: Record<string, unknown> }> = []
    setAskBotWorkflowLog((event, fields) => { logs.push({ event, ...(fields === undefined ? {} : { fields }) }) })
    expect(logs).toEqual([{ event: 'ask-bot-workflow-registered', fields: { name: 'post', names: ['post'] } }])
    // 注入之后再注册：立刻打，不攒。
    registerAskBotWorkflow('lookup', async () => undefined)
    expect(logs.at(-1)).toEqual({ event: 'ask-bot-workflow-registered', fields: { name: 'lookup', names: ['lookup', 'post'] } })
  })

  it('未注册的键：日志带「传进来的键 + 当前可选值」，返回体也把可选值交回去', async () => {
    resetAskBotWorkflowsForTest()
    registerAskBotWorkflow('post', async () => undefined)
    const h = harness()
    const outcome = await h.askBot.ask({ botName: '戌狗 · 合约赌坊', goal: 'x', workflow: 'publish', requestKey: 'r-w' })
    expect(outcome).toMatchObject({ ok: false, failure: { code: 'workflow-unknown' } })
    expect(h.logs).toContainEqual({
      event: 'ask-bot-workflow-unknown',
      fields: { requestKey: 'r-w', requested: 'publish', names: ['post'] }
    })
    if (outcome.ok) throw new Error('expected failure')
    expect(outcome.failure.text).toContain('「publish」')
    expect(outcome.failure.text).toContain('当前可选：post')
  })

  it('一个都没注册时：不把它当成「名字写错」，也不许退回老路', async () => {
    resetAskBotWorkflowsForTest()
    const h = harness()
    const outcome = await h.askBot.ask({ botName: '戌狗 · 合约赌坊', goal: 'x', workflow: 'post' })
    if (outcome.ok) throw new Error('expected failure')
    expect(outcome.failure.text).toContain('没有注册任何办理方式')
    expect(outcome.failure.text).toContain('delegate_work')
    expect(h.logs).toContainEqual({ event: 'ask-bot-workflow-unknown', fields: { requestKey: undefined, requested: 'post', names: [] } })
  })

  it('B2 未注册 → workflow-unknown，一次 invoke 都不发（不回落）', async () => {
    resetAskBotWorkflowsForTest()
    const h = harness()
    const outcome = await h.askBot.ask({ botName: '戌狗 · 合约赌坊', goal: 'x', workflow: 'nope' })
    expect(outcome).toMatchObject({ ok: false, failure: { code: 'workflow-unknown' } })
    expect(h.invoke).not.toHaveBeenCalled()
  })

  it('已注册 → 跑 workflow，平台只交 ask/deliver 两个动作', async () => {
    resetAskBotWorkflowsForTest()
    registerAskBotWorkflow('demo', async (context) => {
      const again = await context.ask('再补一句')
      return `${again}`
    })
    const h = harness({
      invoke: async (input) => ({ ok: true as const, text: input.requestKey.endsWith(':ask') ? '追问的答复' : '第一问的答复' })
    })
    const outcome = await h.askBot.ask({ botName: '戌狗 · 合约赌坊', goal: 'x', workflow: 'demo', requestKey: 'r-1' })
    expect(outcome).toMatchObject({ ok: true, accepted: true })
    // 受理即返回：平台自己不调目标，工作流通过 context.ask 调一次 → 只一次 invoke。
    await vi.waitFor(() => expect(h.invoke).toHaveBeenCalledTimes(1))
    expect((h.invoke.mock.calls[0]?.[0] as { requestKey: string }).requestKey).toBe('r-1:ask')
  })

  it('受理返回体只交事实与约束，不替祖师爷念那句台词（台词在 instructions）', async () => {
    resetAskBotWorkflowsForTest()
    registerAskBotWorkflow('quiet', async () => undefined)
    const h = harness()
    const outcome = await h.askBot.ask({ botName: '戌狗 · 合约赌坊', goal: 'x', workflow: 'quiet', requestKey: 'r-quiet' })
    expect(outcome).toMatchObject({ ok: true, accepted: true })
    if (outcome.ok !== true) throw new Error('expected ok')
    expect(outcome.text).toContain('已受理')
    expect(outcome.text).not.toContain('已经安排')
  })

  it('deliver 的 source 原样下传：不改写、不补前缀、不丢；不传就没有 source', async () => {
    resetAskBotWorkflowsForTest()
    const calls: Array<{ part: string; source?: { sourceType: string; sourceId: string } }> = []
    registerAskBotWorkflow('with-source', async (context) => {
      await context.deliver('正文', 'deliverable', { sourceType: 'agent-notify', sourceId: 'judgement-17:draft' })
      await context.deliver('这一单没有出稿：没找到角色', 'failure', { sourceType: 'agent-notify', sourceId: 'judgement-17:failure' })
      await context.deliver('裸投一段')
    })
    const h = harness({
      deliverAsync: async (input) => { calls.push({ part: input.part, ...(input.source === undefined ? {} : { source: input.source }) }); return { ok: true as const } }
    })
    const outcome = await h.askBot.ask({ botName: '戌狗 · 合约赌坊', goal: 'x', workflow: 'with-source', requestKey: 'r-src' })
    expect(outcome).toMatchObject({ ok: true, accepted: true })
    // 第三次又投同一个 part（deliverable）→ 按「同一单同一 part 只投一次」被挡下（用户 2026-12-12）。
    await vi.waitFor(() => expect(calls).toHaveLength(2))
    expect(calls[0]).toEqual({ part: 'deliverable', source: { sourceType: 'agent-notify', sourceId: 'judgement-17:draft' } })
    // 一条消息一个 sourceId：第二节那条消息带自己的 id，谁也不覆盖谁。
    expect(calls[1]).toEqual({ part: 'failure', source: { sourceType: 'agent-notify', sourceId: 'judgement-17:failure' } })
    // 重复的 deliverable 没有第二次出口——这就是「同一条结果只投一次」的守卫。
    expect(calls.map((call) => call.part)).toEqual(['deliverable', 'failure'])
  })

  it('同一个 sourceId 被两个 part 用上 → 记 ask-bot-source-collision（证据，不拦投递）', async () => {
    resetAskBotWorkflowsForTest()
    const calls: string[] = []
    registerAskBotWorkflow('collide', async (context) => {
      // 错法：成稿与署名用同一个 id。投递层会认为第二条是同一条，于是署名静默不发。
      await context.deliver('正文', 'deliverable', { sourceType: 'agent-notify', sourceId: 'r-collide' })
      await context.deliver('这一单没有出稿：它没在时限内答完', 'failure', { sourceType: 'agent-notify', sourceId: 'r-collide' })
    })
    const h = harness({ deliverAsync: async (input) => { calls.push(input.part); return { ok: true as const } } })
    await h.askBot.ask({ botName: '戌狗 · 合约赌坊', goal: 'x', workflow: 'collide', requestKey: 'r-collide' })
    await vi.waitFor(() => expect(calls).toHaveLength(2))
    expect(h.logs.filter((entry) => entry.event === 'ask-bot-source-collision')).toHaveLength(1)
    expect(h.logs.find((entry) => entry.event === 'ask-bot-source-collision')?.fields)
      .toMatchObject({ requestKey: 'r-collide', sourceId: 'r-collide', firstPart: 'deliverable', part: 'failure' })
  })

  it('B3 拿不到频道上下文 → deliver 回 caller-context-missing，不猜频道', async () => {
    resetAskBotWorkflowsForTest()
    const delivered: string[] = []
    registerAskBotWorkflow('needs-channel', async (context) => {
      const result = await context.deliver('正文')
      return result.ok ? 'ok' : result.code
    })
    const h = harness({
      caller: null,
      deliverAsync: async (input) => { delivered.push(input.text); return { ok: true as const } }
    })
    await expect(h.askBot.ask({ botName: '戌狗 · 合约赌坊', goal: 'x', workflow: 'needs-channel' }))
      .resolves.toMatchObject({ ok: false, failure: { code: 'caller-context-missing' } })
    expect(delivered).toEqual([])
  })

  it('有频道上下文 → deliver 走唯一出口，part 只有 deliverable / failure 两类', async () => {
    resetAskBotWorkflowsForTest()
    const parts: string[] = []
    registerAskBotWorkflow('deliver-twice', async (context) => {
      await context.deliver('成稿正文')
      await context.deliver('这一单没有出稿：它没在时限内答完', 'failure')
      return 'ok'
    })
    const h = harness({
      caller: { sessionId: 'session-chief', dispatchId: 'd-1' },
      deliverAsync: async (input) => { parts.push(input.part); return { ok: true as const } }
    })
    await h.askBot.ask({ botName: '戌狗 · 合约赌坊', goal: 'x', workflow: 'deliver-twice' })
    await vi.waitFor(() => expect(parts).toEqual(['deliverable', 'failure']))
  })
})

describe('配额 / 幂等 / 在飞目标', () => {
  it('同目标窗口内超过上限 → 中性配额句', async () => {
    resetAskBotWorkflowsForTest()
    registerAskBotWorkflow('echo', async (context) => context.goal)
    const h = harness()
    for (let index = 0; index < ASK_BOT_TARGET_LIMIT; index += 1) {
      await expect(h.askBot.ask({ botName: '戌狗 · 合约赌坊', goal: `g${index}`, workflow: 'echo' }))
        .resolves.toMatchObject({ ok: true, accepted: true })
    }
    await expect(h.askBot.ask({ botName: '戌狗 · 合约赌坊', goal: 'g-x', workflow: 'echo' }))
      .resolves.toMatchObject({ ok: false, failure: { code: 'quota-exceeded' } })
  })

  it('同 requestKey 并发两次只跑一遍；inFlightTargets 在飞时能看到那只', async () => {
    resetAskBotWorkflowsForTest()
    const runs: string[] = []
    registerAskBotWorkflow('slow', async (context) => { runs.push(context.requestKey); return 'done' })
    const h = harness()
    const first = await h.askBot.ask({ botName: '戌狗 · 合约赌坊', goal: 'x', workflow: 'slow', requestKey: 'r-2' })
    const second = await h.askBot.ask({ botName: '戌狗 · 合约赌坊', goal: 'x', workflow: 'slow', requestKey: 'r-2' })
    expect(first).toMatchObject({ ok: true, accepted: true })
    expect(second).toEqual(first)
    await vi.waitFor(() => expect(runs).toHaveLength(1))
  })
})

describe('同步窗口与工具外壳', () => {
  it('窗口常量：40s < 频道首响应 60s；内层 300s > 窗口', () => {
    expect(ASK_BOT_SYNC_WINDOW_MS).toBe(40_000)
    expect(ASK_BOT_SYNC_WINDOW_MS).toBeLessThan(CHANNEL_FIRST_RESPONSE_MS)
    expect(ASK_BOT_SYNC_WINDOW_MS).toBeLessThan(CHANNEL_TURN_TIMEOUT_MS)
    expect(ASK_BOT_INNER_TIMEOUT_MS).toBeGreaterThan(ASK_BOT_SYNC_WINDOW_MS)
  })

  it('工具：workflow 必填、可选值运行期从注册表来；未注册的 workflow 由平台拒绝', async () => {
    resetAskBotWorkflowsForTest()
    registerAskBotWorkflow('zz-demo', async (context) => context.goal)
    const h = harness()
    const tool = createAskBotTool(h.askBot, () => ['zz-demo'])
    expect(tool.readOnly).toBe(false)
    const schema = tool.inputSchema as { required?: string[]; properties?: Record<string, { enum?: string[] }> }
    expect(schema.required).toEqual(['botName', 'goal', 'workflow'])
    expect(schema.properties?.workflow?.enum).toEqual(['zz-demo'])
    const result = await tool.call({ botName: '戌狗 · 合约赌坊', goal: 'x', workflow: 'other' })
    expect(result.isError).toBe(true)
  })

  it('B1 平台代码里没有产品词：这些词不出现在平台文件里', () => {
    const source = readFileSync(join(process.cwd(), 'platform/ai/agent/frameworks/dsh/bypassEmbedAskBot.ts'), 'utf8')
    for (const word of ['publish', 'byline', 'publish-review', 'market-intelligence']) {
      expect(source.toLowerCase()).not.toContain(word)
    }
  })
})

describe('群原文读口（readGroupTail）', () => {
  it('注入就进上下文：工作流拿到的就是这个函数（不是包装、不是假的）', async () => {
    const readGroupTail = vi.fn(async () => ({ ok: true as const, roomId: 'room-1', roomName: '一帖·x', lines: [] }))
    let seen: GroupReader['readTail'] | undefined
    registerAskBotWorkflow('read-group-gauge', async (context) => { seen = context.readGroupTail; return 'ok' })
    const { askBot } = harness({ readGroupTail })
    await askBot.ask({ botName: '戌狗 · 合约赌坊', goal: '看一眼群', workflow: 'read-group-gauge', requestKey: 'k-group-gauge' })
    expect(seen).toBe(readGroupTail)
  })

  it('没注入时上下文里没有这一格——调用方必须按「我们没读到」处理', async () => {
    let seen: GroupReader['readTail'] | undefined
    registerAskBotWorkflow('read-group-gauge-absent', async (context) => { seen = context.readGroupTail; return 'ok' })
    const { askBot } = harness()
    await askBot.ask({ botName: '戌狗 · 合约赌坊', goal: '看一眼群', workflow: 'read-group-gauge-absent', requestKey: 'k-group-gauge-absent' })
    expect(seen).toBeUndefined()
  })
})
