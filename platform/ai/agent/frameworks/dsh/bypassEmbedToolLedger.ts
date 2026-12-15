/**
 * 分析运行的工具预算账（2026-12-12，用户：一次判读最多 3 次工具调用）。
 *
 * 为什么只能在 MCP 这里硬挡：DSH 的 `send` 没有 per-run 工具策略（`cf12b7b77`），
 * 能「在调用之前拒绝」的只有我们自己这台 MCP 服务的工具处理器；DSH 内置工具只能事后审计。
 *
 * 三条边界：
 * 1. **没有登记＝不受限**：普通对话、其它 bot 调用不调 `begin`，老行为一字不变；
 * 2. **数字不在平台里写**：预算由调用方（产品侧 `analysisToolBudgetPolicy`）在 `begin` 时传进来，
 *    平台只做判断，3/2/1 只有产品那一处；
 * 3. **拒绝不抛异常**：给 agent 一句可读的话 + `isError`，让它按已有信息收尾；拒绝也落审计行。
 */

import { createHash } from 'node:crypto'

import type { McpServerTool, McpToolCallResult } from '@platform/mcp/server/index.ts'

/** 与产品侧 `analysisToolBudgetPolicy` 同形；平台不复制数字。 */
export type AnalysisToolBudget = Readonly<{
  maxCalls: number
  askBotMax: number
  webMax: number
}>

export type AnalysisToolLedger = Readonly<{
  runId: string
  botId?: string
  budget: AnalysisToolBudget
}>

type LedgerState = {
  ledger: AnalysisToolLedger
  total: number
  askBot: number
  web: number
}

let active: LedgerState | undefined

/** 一次分析运行开始：清账并开始计数。没有 `begin` 时所有工具不受限。 */
export function beginAnalysisToolLedger(input: AnalysisToolLedger): void {
  active = { ledger: input, total: 0, askBot: 0, web: 0 }
}

/** 一次分析运行结束：撤掉账本；之后调用回到不受限。 */
export function endAnalysisToolLedger(): void {
  active = undefined
}

/** 测试/诊断：当前账本（只读快照），没有就 undefined。 */
export function currentAnalysisToolLedger(): Readonly<{ runId: string; total: number; askBot: number; web: number }> | undefined {
  if (active === undefined) return undefined
  return { runId: active.ledger.runId, total: active.total, askBot: active.askBot, web: active.web }
}

const ASK_BOT = 'ask_bot'
const isWebTool = (name: string): boolean => name === 'web_fetch' || name === 'web_search'

type Admission = Readonly<{ ok: true } | { ok: false; code: string }>

function admit(name: string): Admission {
  if (active === undefined) return { ok: true }
  const { budget } = active.ledger
  if (active.total + 1 > budget.maxCalls) return { ok: false, code: 'tool-budget-total' }
  if (name === ASK_BOT && active.askBot + 1 > budget.askBotMax) return { ok: false, code: 'tool-budget-ask-bot' }
  if (isWebTool(name) && active.web + 1 > budget.webMax) return { ok: false, code: 'tool-budget-web' }
  active.total += 1
  if (name === ASK_BOT) active.askBot += 1
  if (isWebTool(name)) active.web += 1
  return { ok: true }
}

const REFUSED_TEXT = '这次分析的工具预算用完了，请按已有信息收尾。'

function digestOf(value: unknown): string {
  let text: string
  try {
    text = JSON.stringify(value) ?? 'undefined'
  } catch {
    text = 'unserializable'
  }
  return `len=${text.length} sha256=${createHash('sha256').update(text).digest('hex').slice(0, 12)}`
}

export type ToolAuditLog = (event: string, fields: Record<string, unknown>) => void

type WrappedToolInput = Readonly<{
  log: ToolAuditLog
  now?: () => number
}>

/**
 * 把一把 MCP 工具包上预算与审计。没有 `begin` 时直接透传（连审计都不写，因为不知道 runId）。
 */
export function wrapToolWithAnalysisBudget(tool: McpServerTool, input: WrappedToolInput): McpServerTool {
  const now = input.now ?? (() => Date.now())
  return {
    name: tool.name,
    description: tool.description,
    inputSchema: tool.inputSchema,
    call: async (args: unknown): Promise<McpToolCallResult> => {
      const ledger = active?.ledger
      if (ledger === undefined) return tool.call(args)
      const startedAt = now()
      const admission = admit(tool.name)
      if (!admission.ok) {
        const result: McpToolCallResult = {
          isError: true,
          content: [{ type: 'text', text: REFUSED_TEXT }],
          structuredContent: { state: 'refused', failureCode: admission.code }
        }
        audit(input.log, ledger, tool.name, args, result, 0, 'refused-budget', admission.code)
        return result
      }
      try {
        const result = await tool.call(args)
        const failureCode = result.isError
          ? (typeof result.structuredContent?.failureCode === 'string' ? result.structuredContent.failureCode : 'tool-error')
          : undefined
        audit(input.log, ledger, tool.name, args, result, now() - startedAt, result.isError ? 'failed' : 'ok', failureCode)
        return result
      } catch (error) {
        const code = typeof (error as { code?: unknown } | null)?.code === 'string'
          ? String((error as { code: string }).code)
          : 'handler-error'
        audit(input.log, ledger, tool.name, args, undefined, now() - startedAt, 'failed', code)
        throw error
      }
    }
  }
}

function audit(
  log: ToolAuditLog,
  ledger: AnalysisToolLedger,
  tool: string,
  args: unknown,
  result: McpToolCallResult | undefined,
  durationMs: number,
  outcome: 'ok' | 'failed' | 'refused-budget',
  failureCode: string | undefined
): void {
  log('MI_ANALYSIS_TOOL_CALL', {
    runId: ledger.runId,
    botId: ledger.botId ?? 'absent',
    tool,
    argsDigest: digestOf(args),
    resultDigest: result === undefined ? 'absent' : digestOf(result),
    durationMs,
    outcome,
    ...(failureCode === undefined ? {} : { failureCode })
  })
}
