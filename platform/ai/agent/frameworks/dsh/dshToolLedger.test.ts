import { afterEach, describe, expect, it } from 'vitest'

import type { McpServerTool } from '@platform/mcp/server/index.ts'
import {
  beginAnalysisToolLedger,
  bindAnalysisToolLedgerSession,
  endAnalysisToolLedger,
  wrapToolWithAnalysisBudget,
  type DshPendingToolCall
} from './dshToolLedger.ts'

/**
 * 一次分析的工具预算账（用户 2026-12-12：最多 3 次工具调用）。
 *
 * 2026-12-25 并发串账修复后，账本按「分析 run / 调用方会话」隔离：
 * - 有调用方标识时只认登记的 run；别的 bot / 普通会话直接透传、不计数不拒绝；
 * - 没有调用方标识时按该 run 绑定的 DSH 会话日志里「待完成的 tool/call」归属；
 *   归不到任何 run 就透传，不拿进程全局猜。
 *
 * 判据：
 * - 三次放行、第四次拒绝且 executor 没被调用；
 * - 没有 begin 时不设限（普通对话/其它 bot 老行为不变）；
 * - 拒绝也落一行 outcome=refused-budget 的审计，参数只留长度+哈希；
 * - 工具失败记码、不吞异常；
 * - ask_bot / 抓取各有子预算。
 */

type Audit = { event: string; fields: Record<string, unknown> }

type PendingCallsOf = (sessionId: string) => readonly DshPendingToolCall[] | undefined

function harness(
  name: string,
  call?: (args: unknown) => Promise<{ content: { type: 'text'; text: string }[] }>,
  pendingCallsOf?: PendingCallsOf
) {
  const invocations: unknown[] = []
  const audit: Audit[] = []
  let clock = 0
  const tool: McpServerTool = {
    name,
    description: 'test',
    inputSchema: {},
    call: async (args) => {
      invocations.push(args)
      clock += 5
      return call === undefined ? { content: [{ type: 'text', text: 'ok' }] } : call(args)
    }
  }
  const wrapped = wrapToolWithAnalysisBudget(tool, {
    log: (event, fields) => { audit.push({ event, fields }) },
    now: () => clock,
    ...(pendingCallsOf === undefined ? {} : { pendingCallsOf })
  })
  return { wrapped, invocations, audit }
}

const MONKEY = 'zodiac-monkey'
const CALLER = { caller: MONKEY }

afterEach(() => endAnalysisToolLedger())

describe('分析工具预算账', () => {
  it('三次放行，第四次拒绝且 executor 不再被调用；四次都留审计', async () => {
    beginAnalysisToolLedger({ runId: 'run-1', botId: MONKEY, budget: { maxCalls: 3, askBotMax: 2, webMax: 1 } })
    const { wrapped, invocations, audit } = harness('get_news')

    for (let i = 0; i < 3; i += 1) await wrapped.call({ q: i }, CALLER)
    const refused = await wrapped.call({ q: 4 }, CALLER)

    expect(invocations).toHaveLength(3)
    expect(refused.isError).toBe(true)
    expect(refused.structuredContent).toMatchObject({ state: 'refused', failureCode: 'tool-budget-total' })
    // content 块现在是 text | image 两型（2026-12-14 加图片变体）：先断言是文本块，收窄后再读 `.text`。
    // 预算拒绝是给人看的一句话，出图错误——这里断言 type 就是那条「不许拿图片顶文本」的守卫。
    const refusedBlock = refused.content[0]
    expect(refusedBlock?.type).toBe('text')
    if (refusedBlock?.type !== 'text') throw new Error('预算拒绝必须给文本块')
    expect(refusedBlock.text).toContain('工具预算用完了')
    expect(refusedBlock.text).not.toContain('模型额度用完了')
    expect(audit.map((line) => line.fields.outcome)).toEqual(['ok', 'ok', 'ok', 'refused-budget'])
    expect(audit[3]?.fields).toMatchObject({ runId: 'run-1', botId: MONKEY, tool: 'get_news', failureCode: 'tool-budget-total' })
  })

  it('没有 begin → 不受限，也不写审计（老行为一字不变）', async () => {
    const { wrapped, invocations, audit } = harness('get_news')
    for (let i = 0; i < 5; i += 1) await wrapped.call({ q: i }, CALLER)

    expect(invocations).toHaveLength(5)
    expect(audit).toEqual([])
  })

  it('ask_bot 子预算：第 3 次拒绝（总数还没到）', async () => {
    beginAnalysisToolLedger({ runId: 'run-1', botId: MONKEY, budget: { maxCalls: 10, askBotMax: 2, webMax: 1 } })
    const { wrapped, invocations, audit } = harness('ask_bot')

    await wrapped.call({ goal: 'a' }, CALLER)
    await wrapped.call({ goal: 'b' }, CALLER)
    const refused = await wrapped.call({ goal: 'c' }, CALLER)

    expect(invocations).toHaveLength(2)
    expect(refused.structuredContent).toMatchObject({ failureCode: 'tool-budget-ask-bot' })
    expect(audit[2]?.fields).toMatchObject({ outcome: 'refused-budget', failureCode: 'tool-budget-ask-bot' })
  })

  it('抓取子预算：第 2 次拒绝（web_fetch + web_search 合计）', async () => {
    beginAnalysisToolLedger({ runId: 'run-1', botId: MONKEY, budget: { maxCalls: 10, askBotMax: 2, webMax: 1 } })
    const fetch = harness('web_fetch')
    const search = harness('web_search')

    await fetch.wrapped.call({ url: 'https://example.test' }, CALLER)
    const refused = await search.wrapped.call({ query: 'x' }, CALLER)

    expect(fetch.invocations).toHaveLength(1)
    expect(search.invocations).toHaveLength(0)
    expect(refused.structuredContent).toMatchObject({ failureCode: 'tool-budget-web' })
  })

  it('工具失败：审计 failed + 具名码，异常照旧上抛', async () => {
    beginAnalysisToolLedger({ runId: 'run-1', botId: MONKEY, budget: { maxCalls: 3, askBotMax: 2, webMax: 1 } })
    const { wrapped, audit } = harness('get_news', async () => {
      throw Object.assign(new Error('upstream down'), { code: 'news-unavailable' })
    })

    await expect(wrapped.call({}, CALLER)).rejects.toThrow('upstream down')
    expect(audit[0]?.fields).toMatchObject({ outcome: 'failed', failureCode: 'news-unavailable', resultDigest: 'absent' })
  })

  it('审计只写长度+哈希，参数原文不进日志', async () => {
    beginAnalysisToolLedger({ runId: 'run-1', botId: MONKEY, budget: { maxCalls: 3, askBotMax: 2, webMax: 1 } })
    const { wrapped, audit } = harness('get_news')

    await wrapped.call({ secret: 'super-secret-value', q: 1 }, CALLER)

    const serialized = JSON.stringify(audit)
    expect(serialized).not.toContain('super-secret-value')
    expect(audit[0]?.fields.argsDigest).toMatch(/^len=\d+ sha256=[0-9a-f]{12}$/)
    expect(audit[0]?.fields.resultDigest).toMatch(/^len=\d+ sha256=[0-9a-f]{12}$/)
  })

  it('end 之后账本撤掉：再次调用不受限、不再追加审计', async () => {
    beginAnalysisToolLedger({ runId: 'run-1', botId: MONKEY, budget: { maxCalls: 1, askBotMax: 1, webMax: 1 } })
    const { wrapped, invocations, audit } = harness('get_news')
    await wrapped.call({}, CALLER)
    await wrapped.call({}, CALLER) // 已拒
    endAnalysisToolLedger()
    const before = audit.length
    await wrapped.call({}, CALLER)

    expect(invocations).toHaveLength(2)
    expect(audit).toHaveLength(before)
  })
})

describe('工具预算按 run / 调用方会话隔离（2026-12-25 并发串账）', () => {
  it('run A 占着预算时，另一 bot（祖师爷）调 generate_post 不被拒、不扣 A 的账', async () => {
    beginAnalysisToolLedger({ runId: 'run-a', botId: MONKEY, budget: { maxCalls: 3, askBotMax: 2, webMax: 1 } })
    const news = harness('get_news')
    const post = harness('generate_post')

    await news.wrapped.call({ q: 1 }, CALLER)
    await news.wrapped.call({ q: 2 }, CALLER)
    const other = await post.wrapped.call({ submittedBy: '祖师爷' }, { caller: 'channel-bot' })

    expect(other.isError).toBeUndefined()
    expect(post.invocations).toHaveLength(1)
    // 祖师爷这次调用不落 A 的审计、也不占 A 的额度。
    expect(news.audit.map((line) => line.fields.outcome)).toEqual(['ok', 'ok'])
    expect(post.audit).toEqual([])
    // A 的第 4 次仍按总预算拒绝（前 2 次 + 祖师爷那 1 次不算 = 还能再放 1 次，再第 4 次才拒）。
    await news.wrapped.call({ q: 3 }, CALLER)
    const refused = await news.wrapped.call({ q: 4 }, CALLER)
    expect(refused.structuredContent).toMatchObject({ failureCode: 'tool-budget-total' })
    expect(news.invocations).toHaveLength(3)
  })

  it('两个分析 run 并发各自计数，互不占额度', async () => {
    beginAnalysisToolLedger({ runId: 'run-a', botId: 'zodiac-monkey', budget: { maxCalls: 3, askBotMax: 2, webMax: 1 } })
    beginAnalysisToolLedger({ runId: 'run-b', botId: 'zodiac-dragon', budget: { maxCalls: 3, askBotMax: 2, webMax: 1 } })
    const a = harness('get_news')
    const b = harness('get_news')

    for (let i = 0; i < 3; i += 1) {
      await a.wrapped.call({ q: i }, { caller: 'zodiac-monkey' })
      await b.wrapped.call({ q: i }, { caller: 'zodiac-dragon' })
    }
    const refusedA = await a.wrapped.call({ q: 4 }, { caller: 'zodiac-monkey' })
    const refusedB = await b.wrapped.call({ q: 4 }, { caller: 'zodiac-dragon' })

    expect(refusedA.structuredContent).toMatchObject({ failureCode: 'tool-budget-total' })
    expect(refusedB.structuredContent).toMatchObject({ failureCode: 'tool-budget-total' })
    expect(a.audit.every((line) => line.fields.runId === 'run-a')).toBe(true)
    expect(b.audit.every((line) => line.fields.runId === 'run-b')).toBe(true)
  })

  it('普通会话（没有登记调用方）不受限、不写审计', async () => {
    beginAnalysisToolLedger({ runId: 'run-a', botId: MONKEY, budget: { maxCalls: 1, askBotMax: 1, webMax: 1 } })
    const normal = harness('get_news')

    for (let i = 0; i < 4; i += 1) {
      const result = await normal.wrapped.call({ q: i }, { caller: 'chief' })
      expect(result.isError).toBeUndefined()
    }
    expect(normal.invocations).toHaveLength(4)
    expect(normal.audit).toEqual([])
  })

  it('没有调用方标识时按 DSH 会话日志里的待完成 tool/call 归属；别的会话调用透传', async () => {
    beginAnalysisToolLedger({ runId: 'run-a', botId: MONKEY, budget: { maxCalls: 3, askBotMax: 2, webMax: 1 } })
    bindAnalysisToolLedgerSession('run-a', 'session-monkey-part')
    const pending: readonly DshPendingToolCall[] = [
      { callId: 'c1', name: 'mcp__macrobay__get_news', arguments: '{"q":1}' },
      { callId: 'c2', name: 'mcp__macrobay__get_news', arguments: '{"q":2}' },
      { callId: 'c3', name: 'mcp__macrobay__get_news', arguments: '{"q":3}' },
      { callId: 'c4', name: 'mcp__macrobay__get_news', arguments: '{"q":4}' }
    ]
    const news = harness('get_news', undefined, (sessionId) => (sessionId === 'session-monkey-part' ? pending : undefined))
    const post = harness('generate_post', undefined, (sessionId) => (sessionId === 'session-monkey-part' ? pending : undefined))

    await news.wrapped.call({ q: 1 })
    await news.wrapped.call({ q: 2 })
    // 祖师爷的 generate_post 不在申猴会话的待完成调用里 → 透传、不计数。
    const other = await post.wrapped.call({ submittedBy: '祖师爷' })
    expect(other.isError).toBeUndefined()
    expect(post.invocations).toHaveLength(1)
    expect(post.audit).toEqual([])

    await news.wrapped.call({ q: 3 })
    const refused = await news.wrapped.call({ q: 4 })
    expect(refused.structuredContent).toMatchObject({ failureCode: 'tool-budget-total' })
    expect(news.audit.map((line) => line.fields.outcome)).toEqual(['ok', 'ok', 'ok', 'refused-budget'])
    expect(news.audit[0]?.fields).toMatchObject({ runId: 'run-a', botId: MONKEY })
  })

  it('两个 run 的会话同时有待完成的同名调用 → 归属不明，不串账、不拒绝', async () => {
    beginAnalysisToolLedger({ runId: 'run-a', botId: 'zodiac-monkey', budget: { maxCalls: 1, askBotMax: 1, webMax: 1 } })
    beginAnalysisToolLedger({ runId: 'run-b', botId: 'zodiac-dragon', budget: { maxCalls: 1, askBotMax: 1, webMax: 1 } })
    bindAnalysisToolLedgerSession('run-a', 'session-a')
    bindAnalysisToolLedgerSession('run-b', 'session-b')
    const pending: readonly DshPendingToolCall[] = [
      { callId: 'c1', name: 'mcp__macrobay__get_news', arguments: '{"q":1}' }
    ]
    const news = harness('get_news', undefined, () => pending)

    for (let i = 0; i < 3; i += 1) {
      const result = await news.wrapped.call({ q: 1 })
      expect(result.isError).toBeUndefined()
    }
    expect(news.invocations).toHaveLength(3)
    expect(news.audit).toEqual([])
  })

  it('按 allowedTools 收窄：名单外的写/候选工具透传不计数；ask_bot 子预算仍计数', async () => {
    beginAnalysisToolLedger({
      runId: 'run-a',
      botId: MONKEY,
      budget: { maxCalls: 10, askBotMax: 1, webMax: 1 },
      allowedTools: ['get_news']
    })
    const news = harness('get_news')
    const score = harness('score_post_candidates')
    const ask = harness('ask_bot')

    await news.wrapped.call({ q: 1 }, CALLER)
    const other = await score.wrapped.call({}, CALLER)
    expect(other.isError).toBeUndefined()
    expect(score.invocations).toHaveLength(1)
    expect(score.audit).toEqual([])

    await ask.wrapped.call({ goal: 'a' }, CALLER)
    const refusedAsk = await ask.wrapped.call({ goal: 'b' }, CALLER)
    expect(refusedAsk.structuredContent).toMatchObject({ failureCode: 'tool-budget-ask-bot' })
    // 名单内的 get_news 仍正常计数放行（ask_bot 被拒的那次不算调用）。
    const again = await news.wrapped.call({ q: 2 }, CALLER)
    expect(again.isError).toBeUndefined()
    expect(news.invocations).toHaveLength(2)
  })
})
