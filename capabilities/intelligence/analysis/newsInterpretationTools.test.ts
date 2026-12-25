import { describe, expect, it, vi } from 'vitest'

import {
  analysisAllowedToolsFor,
  newsAllowedToolsOfZodiacKey,
  newsAuthorAllowedToolsOfRun,
  newsSentimentAllowedToolsOfRole
} from '@capabilities/intelligence'
import { intelligenceAgentRoles } from '../agents/roles'
import { newsAnalysisAuthors } from './newsAnalysisAuthors'
import {
  logNewsToolAudit, newsToolAuditOf, newsVerificationInstruction, newsVerificationToolNames,
  newsVerificationWriteToolsOf
} from '@capabilities/intelligence'
import {
  beginAnalysisToolLedger,
  endAnalysisToolLedger,
  wrapToolWithAnalysisBudget
} from '@platform/ai/agent/capabilities/runtime'

/**
 * 申猴自己查（用户 2026-12-09）：只读工具白名单、核实指令、工具审计三件。
 *
 * 钉四件：名单来自角色声明（不另编）；写工具一个都不进（守卫）；指令说清「不是给的数就去查」；
 * 审计能给出调用次数与失败数，且工具失败不影响出稿（这里只记账）。
 */
const monkeyTools = intelligenceAgentRoles.find(role => role.zodiacKey === 'news-sentiment')!.tools

describe('只读工具白名单', () => {
  it('takes the list from the role declaration instead of inventing a second one', () => {
    // 角色声明的那组，外加 DSH 内置的网页读取（只读、用于读原文）；不另编清单。
    // 2026-12-09：网页读取 + 搜索两件都给（正文缺失时先抓、抓不到再搜）。
    expect(newsSentimentAllowedToolsOfRole()).toEqual([...newsVerificationToolNames(monkeyTools), 'web_search', 'web_fetch'])
    // 五件必须都在：查舆情 / 查单条 / 查时间轴 / 市场上下文 / 证据摘录。
    for (const toolId of ['query_news_sentiment', 'get_news_sentiment_item', 'get_intelligence_timeline', 'get_market_analysis_context', 'get_evidence_excerpt']) {
      expect(newsSentimentAllowedToolsOfRole()).toContain(toolId)
    }
    expect(analysisAllowedToolsFor('news-sentiment')).toEqual(newsSentimentAllowedToolsOfRole())
  })

  it('never lets a write tool into the allowlist', () => {
    // 角色里现在一个写工具都没有——这条守的是「以后有人往角色里塞一个」。
    expect(newsVerificationWriteToolsOf(monkeyTools)).toEqual([])
    // 构造一个写工具：它必须被过滤掉。
    expect(newsVerificationToolNames(['query_news_sentiment', 'update_intelligence_source', 'delete_news_item', 'submit_analysis_note']))
      .toEqual(['query_news_sentiment'])
  })
})

describe('核实指令（#88：题面已给数据不重复读工具）', () => {
  it('题面已给数据不重复调用读取工具；缺的数字如实说明，不编造', () => {
    for (const language of ['zh-CN', 'en-US'] as const) {
      const text = newsVerificationInstruction(language)
      expect(text.length).toBeGreaterThan(0)
    }
    const zh = newsVerificationInstruction('zh-CN')
    expect(zh).toContain('原文包')
    expect(zh).toContain('不要调用')
    expect(zh).toContain('get_news_sentiment_item')
    expect(zh).toContain('query_news_sentiment')
    expect(zh).toContain('get_news_material')
    expect(zh).toContain('get_evidence_excerpt')
    expect(zh).toContain('如实')
    expect(zh).not.toContain('调用工具核实')
    const en = newsVerificationInstruction('en-US')
    expect(en).toContain('do not call')
    expect(en).toContain('get_news_sentiment_item')
    expect(en).not.toContain('call a tool to verify')
  })
})

describe('工具审计', () => {
  it('counts calls and failures per tool, and logs one line', () => {
    const audit = newsToolAuditOf([
      { toolId: 'query_news_sentiment', ok: true },
      { toolId: 'query_news_sentiment', ok: false },
      { toolId: 'get_evidence_excerpt', ok: true }
    ])
    expect(audit).toMatchObject({ total: 3, failures: 1 })
    expect(audit.byTool['query_news_sentiment']).toEqual({ calls: 2, failures: 1 })
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined)
    logNewsToolAudit('mi-ar-1', audit)
    const line = log.mock.calls.map(call => call.map(String).join(' ')).find(text => text.includes('MI_NEWS_VERIFICATION_TOOLS'))!
    log.mockRestore()
    expect(line).toContain('"total":3')
    expect(line).toContain('"failures":1')
  })
})

describe('新闻作者池每个角色的工具都在该 run 的 allowedTools 内（2026-12-25 阻断修复）', () => {
  it('白尾/朱尾/青尾/墨尾的 role.tools（剔除写工具）全部覆盖，含 get_source_health', () => {
    expect(newsAnalysisAuthors).toHaveLength(4)
    for (const author of newsAnalysisAuthors) {
      const role = intelligenceAgentRoles.find(candidate => candidate.agentId === author.agentId)
      expect(role, author.agentId).toBeDefined()
      const allowed = newsAuthorAllowedToolsOfRun({ assignedAuthorAgentId: author.agentId })
      for (const tool of newsVerificationToolNames(role!.tools)) {
        expect(allowed, `${author.zodiacKey} 缺 ${tool}`).toContain(tool)
      }
      expect(allowed).toContain('get_source_health')
      expect(analysisAllowedToolsFor(author.zodiacKey)).toEqual(newsAllowedToolsOfZodiacKey(author.zodiacKey))
    }
    // 旧 run 没有作者绑定 → 回落申猴名单，行为不变。
    expect(newsAuthorAllowedToolsOfRun({})).toEqual(newsSentimentAllowedToolsOfRole())
  })

  it('每个新闻作者角色的每个工具都受 maxCalls 计数，第 4 次按 tool-budget-total 拒绝', async () => {
    for (const author of newsAnalysisAuthors) {
      const role = intelligenceAgentRoles.find(candidate => candidate.agentId === author.agentId)!
      const allowed = newsAuthorAllowedToolsOfRun({ assignedAuthorAgentId: author.agentId })
      for (const toolName of newsVerificationToolNames(role.tools)) {
        beginAnalysisToolLedger({
          runId: `run-${author.zodiacKey}-${toolName}`,
          botId: author.zodiacKey,
          budget: { maxCalls: 3, askBotMax: 2, webMax: 1 },
          allowedTools: allowed
        })
        const tool = {
          name: toolName,
          description: 'test',
          inputSchema: {},
          call: async () => ({ content: [{ type: 'text' as const, text: 'ok' }] })
        }
        const wrapped = wrapToolWithAnalysisBudget(tool, { log: () => undefined })
        for (let i = 0; i < 3; i += 1) {
          expect((await wrapped.call({}, { caller: author.zodiacKey })).isError, `${author.zodiacKey} ${toolName} #${i + 1}`).toBeUndefined()
        }
        const refused = await wrapped.call({}, { caller: author.zodiacKey })
        expect(refused.structuredContent, `${author.zodiacKey} ${toolName} 第 4 次`).toMatchObject({ failureCode: 'tool-budget-total' })
        endAnalysisToolLedger(`run-${author.zodiacKey}-${toolName}`)
      }
    }
  })
})
