import { afterEach, describe, expect, it } from 'vitest'

import type { McpServerTool } from '@platform/mcp/server/index.ts'
import {
  beginAnalysisToolLedger,
  endAnalysisToolLedger,
  wrapToolWithAnalysisBudget
} from './bypassEmbedToolLedger.ts'

/**
 * 一次分析的工具预算账（用户 2026-12-12：最多 3 次工具调用）。
 *
 * 判据：
 * - 三次放行、第四次拒绝且 executor 没被调用；
 * - 没有 begin 时不设限（普通对话/其它 bot 老行为不变）；
 * - 拒绝也落一行 outcome=refused-budget 的审计，参数只留长度+哈希；
 * - 工具失败记码、不吞异常；
 * - ask_bot / 抓取各有子预算。
 */

type Audit = { event: string; fields: Record<string, unknown> }

function harness(name: string, call?: (args: unknown) => Promise<{ content: { type: 'text'; text: string }[] }>) {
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
    now: () => clock
  })
  return { wrapped, invocations, audit }
}

afterEach(() => endAnalysisToolLedger())

describe('分析工具预算账', () => {
  it('三次放行，第四次拒绝且 executor 不再被调用；四次都留审计', async () => {
    beginAnalysisToolLedger({ runId: 'run-1', botId: 'session-monkey', budget: { maxCalls: 3, askBotMax: 2, webMax: 1 } })
    const { wrapped, invocations, audit } = harness('get_news')

    for (let i = 0; i < 3; i += 1) await wrapped.call({ q: i })
    const refused = await wrapped.call({ q: 4 })

    expect(invocations).toHaveLength(3)
    expect(refused.isError).toBe(true)
    expect(refused.structuredContent).toMatchObject({ state: 'refused', failureCode: 'tool-budget-total' })
    // content 块现在是 text | image 两型（2026-12-14 加图片变体）：先断言是文本块，收窄后再读 `.text`。
    // 预算拒绝是给人看的一句话，出图错误——这里断言 type 就是那条「不许拿图片顶文本」的守卫。
    const refusedBlock = refused.content[0]
    expect(refusedBlock?.type).toBe('text')
    if (refusedBlock?.type !== 'text') throw new Error('预算拒绝必须给文本块')
    expect(refusedBlock.text).toContain('工具预算用完了')
    expect(audit.map((line) => line.fields.outcome)).toEqual(['ok', 'ok', 'ok', 'refused-budget'])
    expect(audit[3]?.fields).toMatchObject({ runId: 'run-1', botId: 'session-monkey', tool: 'get_news', failureCode: 'tool-budget-total' })
  })

  it('没有 begin → 不受限，也不写审计（老行为一字不变）', async () => {
    const { wrapped, invocations, audit } = harness('get_news')
    for (let i = 0; i < 5; i += 1) await wrapped.call({ q: i })

    expect(invocations).toHaveLength(5)
    expect(audit).toEqual([])
  })

  it('ask_bot 子预算：第 3 次拒绝（总数还没到）', async () => {
    beginAnalysisToolLedger({ runId: 'run-1', budget: { maxCalls: 10, askBotMax: 2, webMax: 1 } })
    const { wrapped, invocations, audit } = harness('ask_bot')

    await wrapped.call({ goal: 'a' })
    await wrapped.call({ goal: 'b' })
    const refused = await wrapped.call({ goal: 'c' })

    expect(invocations).toHaveLength(2)
    expect(refused.structuredContent).toMatchObject({ failureCode: 'tool-budget-ask-bot' })
    expect(audit[2]?.fields).toMatchObject({ outcome: 'refused-budget', failureCode: 'tool-budget-ask-bot' })
  })

  it('抓取子预算：第 2 次拒绝（web_fetch + web_search 合计）', async () => {
    beginAnalysisToolLedger({ runId: 'run-1', budget: { maxCalls: 10, askBotMax: 2, webMax: 1 } })
    const fetch = harness('web_fetch')
    const search = harness('web_search')

    await fetch.wrapped.call({ url: 'https://example.test' })
    const refused = await search.wrapped.call({ query: 'x' })

    expect(fetch.invocations).toHaveLength(1)
    expect(search.invocations).toHaveLength(0)
    expect(refused.structuredContent).toMatchObject({ failureCode: 'tool-budget-web' })
  })

  it('工具失败：审计 failed + 具名码，异常照旧上抛', async () => {
    beginAnalysisToolLedger({ runId: 'run-1', budget: { maxCalls: 3, askBotMax: 2, webMax: 1 } })
    const { wrapped, audit } = harness('get_news', async () => {
      throw Object.assign(new Error('upstream down'), { code: 'news-unavailable' })
    })

    await expect(wrapped.call({})).rejects.toThrow('upstream down')
    expect(audit[0]?.fields).toMatchObject({ outcome: 'failed', failureCode: 'news-unavailable', resultDigest: 'absent' })
  })

  it('审计只写长度+哈希，参数原文不进日志', async () => {
    beginAnalysisToolLedger({ runId: 'run-1', budget: { maxCalls: 3, askBotMax: 2, webMax: 1 } })
    const { wrapped, audit } = harness('get_news')

    await wrapped.call({ secret: 'super-secret-value', q: 1 })

    const serialized = JSON.stringify(audit)
    expect(serialized).not.toContain('super-secret-value')
    expect(audit[0]?.fields.argsDigest).toMatch(/^len=\d+ sha256=[0-9a-f]{12}$/)
    expect(audit[0]?.fields.resultDigest).toMatch(/^len=\d+ sha256=[0-9a-f]{12}$/)
  })

  it('end 之后账本撤掉：再次调用不受限、不再追加审计', async () => {
    beginAnalysisToolLedger({ runId: 'run-1', budget: { maxCalls: 1, askBotMax: 1, webMax: 1 } })
    const { wrapped, invocations, audit } = harness('get_news')
    await wrapped.call({})
    await wrapped.call({}) // 已拒
    endAnalysisToolLedger()
    const before = audit.length
    await wrapped.call({})

    expect(invocations).toHaveLength(2)
    expect(audit).toHaveLength(before)
  })
})
