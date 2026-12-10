import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it, vi } from 'vitest'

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
} from './bypassEmbedAskBot'

const roles = [
  { roleId: 'zodiac-dog', name: '戌狗 · 永续持仓' },
  { roleId: 'zodiac-snake', name: '巳蛇 · 审稿发帖' }
]
const rosterMap = { 'zodiac-dog': 'session-dog-current', 'zodiac-snake': 'session-snake-current' }
const botExists = (botId: string) => botId === 'session-dog-current' || botId === 'session-snake-current'

function harness(options: {
  invoke?: (input: { botId: string; goal: string; requestKey: string; timeoutMs: number }) => Promise<
    { ok: true; text: string; usage?: number | null }
    | { ok: false; code: 'timeout' | 'invoke-failed' | 'empty-answer' | 'aborted'; dshCode?: string; detail?: string }
  >
  caller?: { sessionId?: string; dispatchId?: string } | null
  deliverAsync?: (input: {
    text: string
    requestKey: string
    part: string
    source?: { sourceType: 'inbound-reply' | 'task-result' | 'agent-notify' | 'notification'; sourceId: string }
  }) => Promise<{ ok: true } | { ok: false; code: string }>
  derived?: (key: string) => number
  rosterBots?: () => readonly { id: string; name: string }[]
} = {}) {
  const records: Array<Record<string, unknown>> = []
  const logs: Array<{ event: string; fields?: Record<string, unknown> }> = []
  const invoke = vi.fn(options.invoke ?? (async () => ({ ok: true as const, text: '戌狗的答复正文', usage: 321 })))
  let clock = 1_000_000
  const askBot = createAskBot({
    roles: () => roles,
    rosterMap: () => rosterMap,
    botExists,
    invoke: invoke as never,
    ...(options.deliverAsync === undefined ? {} : { deliverAsync: options.deliverAsync }),
    callerContext: () => (options.caller === undefined ? { sessionId: 'session-chief', dispatchId: 'd-1' } : options.caller),
    record: (entry) => { records.push(entry) },
    log: (event, fields) => { logs.push({ event, ...(fields === undefined ? {} : { fields }) }) },
    now: () => clock,
    ...(options.derived === undefined ? {} : { derivedCount: options.derived }),
    ...(options.rosterBots === undefined ? {} : { rosterBots: options.rosterBots })
  })
  return { askBot, invoke, records, logs, advance: (ms: number) => { clock += ms } }
}

describe('目标解析', () => {
  it('精确角色名 → 花名册里的当前 botId；别名副本 → history-copy；模糊 → bot-not-found', () => {
    expect(resolveAskBotTarget({ botName: '戌狗 · 永续持仓', roles, rosterMap, botExists }))
      .toEqual({ ok: true, roleId: 'zodiac-dog', botId: 'session-dog-current', name: '戌狗 · 永续持仓' })
    expect(resolveAskBotTarget({ botName: '戌狗 · 永续持仓 · 2026-12-10 05:45', roles, rosterMap, botExists }))
      .toEqual({ ok: false, code: 'history-copy' })
    for (const name of ['戌狗', '', '戌狗 · 永续']) {
      expect(resolveAskBotTarget({ botName: name, roles, rosterMap, botExists })).toEqual({ ok: false, code: 'bot-not-found' })
    }
  })

  it('映射指向不存在的 bot → bot-not-found；角色停用 → bot-disabled', () => {
    expect(resolveAskBotTarget({ botName: '巳蛇 · 审稿发帖', roles, rosterMap: { 'zodiac-snake': 'gone' }, botExists }))
      .toEqual({ ok: false, code: 'bot-not-found' })
    expect(resolveAskBotTarget({
      botName: '戌狗 · 永续持仓', roles: [{ roleId: 'zodiac-dog', name: '戌狗 · 永续持仓', enabled: false }], rosterMap, botExists
    })).toEqual({ ok: false, code: 'bot-disabled' })
  })
})

describe('取证：名字解析到谁、发给谁、DSH 为什么失败（2026-12-10 真机）', () => {
  it('ask-bot-resolved 带目标 id、请求名与同名副本，能看出为什么选了这一个', async () => {
    resetAskBotWorkflowsForTest()
    const h = harness({
      rosterBots: () => [
        { id: 'session-dog-current', name: '戌狗 · 永续持仓' },
        { id: 'session-dog-copy', name: '戌狗 · 永续持仓 · 2026-12-10 12:47 GMT+8' }
      ]
    })
    await h.askBot.ask({ botName: '戌狗 · 永续持仓', goal: 'x', callerBotId: 'c', requestKey: 'r-res' })
    expect(h.logs).toContainEqual({
      event: 'ask-bot-resolved',
      fields: {
        requestKey: 'r-res',
        requestedName: '戌狗 · 永续持仓',
        roleId: 'zodiac-dog',
        targetBotId: 'session-dog-current',
        candidates: [
          { id: 'session-dog-current', name: '戌狗 · 永续持仓' },
          { id: 'session-dog-copy', name: '戌狗 · 永续持仓 · 2026-12-10 12:47 GMT+8' }
        ]
      }
    })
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
    await h.askBot.ask({ botName: '戌狗 · 永续持仓', goal: 'x', workflow: 'post', callerBotId: 'c', requestKey: 'r-inv' })
    await vi.waitFor(() => expect(h.logs.some((entry) => entry.event === 'ask-bot-invoked')).toBe(true))
    expect(h.logs).toContainEqual({
      event: 'ask-bot-invoked',
      fields: { requestKey: 'r-inv', workflow: 'post', targetBotId: 'session-dog-current', targetName: '戌狗 · 永续持仓' }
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
    const outcome = await h.askBot.ask({ botName: '戌狗 · 永续持仓', goal: 'x', callerBotId: 'c', requestKey: 'r-fail' })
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

describe('防循环（2026-12-10 Chief 定：同一只目标在飞就拒）', () => {
  it('A 让同一只 A 再做一件事 → 第二单被拒，零 invoke（自环在第二跳停住）', async () => {
    resetAskBotWorkflowsForTest()
    let release: () => void = () => {}
    registerAskBotWorkflow('slow', () => new Promise<void>((resolve) => { release = resolve }))
    const h = harness()
    const first = await h.askBot.ask({
      botName: '戌狗 · 永续持仓', goal: 'x', workflow: 'slow', requestKey: 'r-loop-1', callerBotId: 'c'
    })
    expect(first).toMatchObject({ ok: true, accepted: true })
    const second = await h.askBot.ask({
      botName: '戌狗 · 永续持仓', goal: 'y', workflow: 'slow', requestKey: 'r-loop-2', callerBotId: 'c'
    })
    expect(second).toMatchObject({ ok: false, failure: { code: 'chain-too-deep' } })
    expect(h.logs).toContainEqual({
      event: 'ask-bot-dispatch-refused',
      fields: { reason: 'target-busy', requestKey: 'r-loop-2', targetBotId: 'session-dog-current' }
    })
    release()
  })

  it('两只不同的角色各自被派：互不影响（不许误杀）', async () => {
    resetAskBotWorkflowsForTest()
    let release: () => void = () => {}
    registerAskBotWorkflow('slow', () => new Promise<void>((resolve) => { release = resolve }))
    const h = harness()
    const dog = await h.askBot.ask({ botName: '戌狗 · 永续持仓', goal: 'x', workflow: 'slow', requestKey: 'r-a', callerBotId: 'c' })
    const snake = await h.askBot.ask({ botName: '巳蛇 · 审稿发帖', goal: 'y', workflow: 'slow', requestKey: 'r-b', callerBotId: 'c' })
    expect(dog).toMatchObject({ ok: true, accepted: true })
    expect(snake).toMatchObject({ ok: true, accepted: true })
    release()
  })
})

describe('失败句', () => {
  it('每码一句、互不相同、不含内部信息；配额句中性', () => {
    const codes = ['bot-not-found', 'bot-disabled', 'goal-too-long', 'timeout', 'invoke-failed', 'empty-answer', 'aborted'] as const
    const texts = codes.map((code) => askBotFailureText(code, { name: '戌狗 · 永续持仓' }))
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
    const outcome = await h.askBot.ask({ botName: '戌狗 · 永续持仓', goal: 'x', workflow: 'publish', requestKey: 'r-w', callerBotId: 'c' })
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
    const outcome = await h.askBot.ask({ botName: '戌狗 · 永续持仓', goal: 'x', workflow: 'post', callerBotId: 'c' })
    if (outcome.ok) throw new Error('expected failure')
    expect(outcome.failure.text).toContain('没有注册任何办理方式')
    expect(outcome.failure.text).toContain('delegate_work')
    expect(h.logs).toContainEqual({ event: 'ask-bot-workflow-unknown', fields: { requestKey: undefined, requested: 'post', names: [] } })
  })

  it('B2 未注册 → workflow-unknown，一次 invoke 都不发（不回落）', async () => {
    resetAskBotWorkflowsForTest()
    const h = harness()
    const outcome = await h.askBot.ask({ botName: '戌狗 · 永续持仓', goal: 'x', workflow: 'nope', callerBotId: 'c' })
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
    const outcome = await h.askBot.ask({ botName: '戌狗 · 永续持仓', goal: 'x', workflow: 'demo', requestKey: 'r-1', callerBotId: 'c' })
    expect(outcome).toMatchObject({ ok: true, accepted: true })
    // 受理即返回：平台自己不调目标，工作流通过 context.ask 调一次 → 只一次 invoke。
    await vi.waitFor(() => expect(h.invoke).toHaveBeenCalledTimes(1))
    expect((h.invoke.mock.calls[0]?.[0] as { requestKey: string }).requestKey).toBe('r-1:ask')
  })

  it('受理返回体只交事实与约束，不替祖师爷念那句台词（台词在 instructions）', async () => {
    resetAskBotWorkflowsForTest()
    registerAskBotWorkflow('quiet', async () => undefined)
    const h = harness()
    const outcome = await h.askBot.ask({ botName: '戌狗 · 永续持仓', goal: 'x', workflow: 'quiet', requestKey: 'r-quiet', callerBotId: 'c' })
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
    const outcome = await h.askBot.ask({ botName: '戌狗 · 永续持仓', goal: 'x', workflow: 'with-source', requestKey: 'r-src', callerBotId: 'c' })
    expect(outcome).toMatchObject({ ok: true, accepted: true })
    await vi.waitFor(() => expect(calls).toHaveLength(3))
    expect(calls[0]).toEqual({ part: 'deliverable', source: { sourceType: 'agent-notify', sourceId: 'judgement-17:draft' } })
    // 一条消息一个 sourceId：第二节那条消息带自己的 id，谁也不覆盖谁。
    expect(calls[1]).toEqual({ part: 'failure', source: { sourceType: 'agent-notify', sourceId: 'judgement-17:failure' } })
    // 不传 source：一个字段都不带（现状不变，不许补默认值）。
    expect(calls[2]).toEqual({ part: 'deliverable' })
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
    await h.askBot.ask({ botName: '戌狗 · 永续持仓', goal: 'x', workflow: 'collide', requestKey: 'r-collide', callerBotId: 'c' })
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
    await expect(h.askBot.ask({ botName: '戌狗 · 永续持仓', goal: 'x', workflow: 'needs-channel', callerBotId: 'c' }))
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
    await h.askBot.ask({ botName: '戌狗 · 永续持仓', goal: 'x', workflow: 'deliver-twice', callerBotId: 'c' })
    await vi.waitFor(() => expect(parts).toEqual(['deliverable', 'failure']))
  })
})

describe('配额 / 幂等 / 在飞目标', () => {
  it('同目标窗口内超过上限 → 中性配额句', async () => {
    resetAskBotWorkflowsForTest()
    registerAskBotWorkflow('echo', async (context) => context.goal)
    const h = harness()
    for (let index = 0; index < ASK_BOT_TARGET_LIMIT; index += 1) {
      await expect(h.askBot.ask({ botName: '戌狗 · 永续持仓', goal: `g${index}`, workflow: 'echo', callerBotId: 'c' }))
        .resolves.toMatchObject({ ok: true, accepted: true })
    }
    await expect(h.askBot.ask({ botName: '戌狗 · 永续持仓', goal: 'g-x', workflow: 'echo', callerBotId: 'c' }))
      .resolves.toMatchObject({ ok: false, failure: { code: 'quota-exceeded' } })
  })

  it('同 requestKey 并发两次只跑一遍；inFlightTargets 在飞时能看到那只', async () => {
    resetAskBotWorkflowsForTest()
    const runs: string[] = []
    registerAskBotWorkflow('slow', async (context) => { runs.push(context.requestKey); return 'done' })
    const h = harness()
    const first = await h.askBot.ask({ botName: '戌狗 · 永续持仓', goal: 'x', workflow: 'slow', requestKey: 'r-2', callerBotId: 'c' })
    const second = await h.askBot.ask({ botName: '戌狗 · 永续持仓', goal: 'x', workflow: 'slow', requestKey: 'r-2', callerBotId: 'c' })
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
    const tool = createAskBotTool(h.askBot, 'session-chief', () => ['zz-demo'])
    expect(tool.readOnly).toBe(false)
    const schema = tool.inputSchema as { required?: string[]; properties?: Record<string, { enum?: string[] }> }
    expect(schema.required).toEqual(['botName', 'goal', 'workflow'])
    expect(schema.properties?.workflow?.enum).toEqual(['zz-demo'])
    const result = await tool.call({ botName: '戌狗 · 永续持仓', goal: 'x', workflow: 'other' })
    expect(result.isError).toBe(true)
  })

  it('B1 平台代码里没有产品词：这些词不出现在平台文件里', () => {
    const source = readFileSync(join(process.cwd(), 'platform/desktop/main/bypassEmbed/bypassEmbedAskBot.ts'), 'utf8')
    for (const word of ['publish', 'byline', 'publish-review', 'market-intelligence']) {
      expect(source.toLowerCase()).not.toContain(word)
    }
  })
})
