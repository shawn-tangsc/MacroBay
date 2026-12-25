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
 *
 * 2026-12-25 并发串账修复（用户报：频道祖师爷的 `generate_post` 被申猴判读 run 拒了）：
 * 原来 `active` 是进程级单本账，同进程里所有 bot（频道、其它生肖、普通会话、并发其它 run）的
 * MCP 调用都会被算进当前 run。现在**按 run 隔离**：
 * - 有调用方标识（MCP 请求头 `x-macrobay-caller` / 上下文 `caller`）时，只认登记了这个调用方的 run；
 *   别的 bot、普通会话直接透传，不计数、不拒绝、不写这个 run 的审计；
 * - 没有调用方标识时，按该 run 在发起调用时绑定的 DSH 会话（`bindAnalysisToolLedgerSession`），
 *   查该会话日志里「已发出、还没拿到结果」的 `tool/call`：同名同参才归到这个 run；
 *   归不到任何 run（或两个 run 同时都有待完成的同名调用＝归属不明）就透传，**不拿进程全局猜**。
 */

import { createHash } from 'node:crypto'

import type { McpServerTool, McpToolCallContext, McpToolCallResult } from '@platform/mcp/server/index.ts'
import { readDshSessionPendingToolCalls, type DshPendingToolCall } from './dshRunUsage'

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
  /**
   * 这次分析档允许的工具（产品侧按角色声明给；缺省＝不按名单收窄）。
   * 名单外的 MCP 工具一律透传、不计数不拒绝——别的 bot 的写工具/候选工具不会因为
   * 这条 run 在跑就被记进它的账。`ask_bot` 的子预算单列，即使名单没写也照样计数。
   */
  allowedTools?: readonly string[]
}>

export type { DshPendingToolCall }

type LedgerState = {
  ledger: AnalysisToolLedger
  /** 这个 run 发起调用时实际用的 DSH 会话（换段后的新 sessionId 或该 bot 的会话）。 */
  sessions: Set<string>
  total: number
  askBot: number
  web: number
}

/** runId → 账本；可同时存在多条并发 run。 */
const active = new Map<string, LedgerState>()
/** 调用方标识（botId / 角色键）→ runId。 */
const callerToRun = new Map<string, string>()

/** 一次分析运行开始：建一本账。没有 `begin` 时所有工具不受限。 */
export function beginAnalysisToolLedger(input: AnalysisToolLedger): void {
  active.set(input.runId, { ledger: input, sessions: new Set(), total: 0, askBot: 0, web: 0 })
  if (input.botId !== undefined && input.botId !== '') callerToRun.set(input.botId, input.runId)
}

/** 把调用方标识（角色键 / botId）绑到这条 run：该标识的调用只算这条 run。 */
export function bindAnalysisToolLedgerBot(runId: string, botId: string): boolean {
  if (botId === '' || !active.has(runId)) return false
  callerToRun.set(botId, runId)
  return true
}

/** 把发起调用的 DSH 会话绑到这条 run：没有调用方标识时按会话日志里的待完成调用归属。 */
export function bindAnalysisToolLedgerSession(runId: string, sessionId: string): boolean {
  if (sessionId === '') return false
  const state = active.get(runId)
  if (state === undefined) return false
  state.sessions.add(sessionId)
  return true
}

/** 一次分析运行结束：撤掉这本账；不传 runId 时清空全部（用例/整体重置）。 */
export function endAnalysisToolLedger(runId?: string): void {
  if (runId === undefined) {
    active.clear()
    callerToRun.clear()
    return
  }
  active.delete(runId)
  for (const [caller, bound] of [...callerToRun]) {
    if (bound === runId) callerToRun.delete(caller)
  }
}

/** 测试/诊断：当前账本（只读快照）。只有一本时返回它；多本并发时返回 undefined（不猜）。 */
export function currentAnalysisToolLedger(): Readonly<{ runId: string; total: number; askBot: number; web: number }> | undefined {
  if (active.size !== 1) return undefined
  const state = [...active.values()][0]
  if (state === undefined) return undefined
  return { runId: state.ledger.runId, total: state.total, askBot: state.askBot, web: state.web }
}

const ASK_BOT = 'ask_bot'
const isWebTool = (name: string): boolean => name === 'web_fetch' || name === 'web_search'

type Admission = Readonly<{ ok: true } | { ok: false; code: string }>

function admit(state: LedgerState, name: string): Admission {
  const { budget } = state.ledger
  if (state.total + 1 > budget.maxCalls) return { ok: false, code: 'tool-budget-total' }
  if (name === ASK_BOT && state.askBot + 1 > budget.askBotMax) return { ok: false, code: 'tool-budget-ask-bot' }
  if (isWebTool(name) && state.web + 1 > budget.webMax) return { ok: false, code: 'tool-budget-web' }
  state.total += 1
  if (name === ASK_BOT) state.askBot += 1
  if (isWebTool(name)) state.web += 1
  return { ok: true }
}

const REFUSED_TEXT = '这次分析的工具预算用完了（本轮工具调用次数上限，与账户/模型额度无关），请按已有信息收尾。'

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

type PendingCallsOf = (sessionId: string) => readonly DshPendingToolCall[] | undefined

type WrappedToolInput = Readonly<{
  log: ToolAuditLog
  now?: () => number
  /** 用例接缝：默认读 DSH 会话日志里的待完成 `tool/call`。 */
  pendingCallsOf?: PendingCallsOf
}>

/** 参数规范化：键序不影响「同名同参」的判断。 */
function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'undefined'
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  const record = value as Record<string, unknown>
  return `{${Object.keys(record).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`).join(',')}}`
}

function parseArguments(raw: string): unknown {
  try {
    return JSON.parse(raw) as unknown
  } catch {
    return undefined
  }
}

/** 这条会话的待完成调用里，有没有这次 MCP 调用的「同名同参」记录。 */
function sessionHasPendingCall(pending: readonly DshPendingToolCall[] | undefined, toolName: string, args: unknown): boolean {
  if (pending === undefined || pending.length === 0) return false
  const expected = new Set([`mcp__macrobay__${toolName}`, toolName])
  const sameName = pending.filter((call) => expected.has(call.name))
  if (sameName.length === 0) return false
  const wanted = canonicalJson(args)
  if (sameName.some((call) => canonicalJson(parseArguments(call.arguments)) === wanted)) return true
  // 参数不是合法 JSON（模型偶发）时，只有一条同名待完成调用才认；多条同名不猜。
  return sameName.length === 1
}

/** 名单给了就只认名单内的工具（`ask_bot` 子预算单列，始终认）。 */
function toolInScope(ledger: AnalysisToolLedger, toolName: string): boolean {
  if (ledger.allowedTools === undefined) return true
  if (ledger.allowedTools.includes(toolName)) return true
  return toolName === ASK_BOT
}

/**
 * 找出这次 MCP 调用属于哪条 run。
 * - 有调用方标识：只认登记了它的那条 run；没登记＝不属于任何预算 run（透传）；
 * - 没有调用方标识：按各 run 绑定的 DSH 会话里「待完成 tool/call」归属；
 *   恰好一条 run 命中才认，0 条或多条（归属不明）都透传。
 */
function ledgerForCall(
  toolName: string,
  args: unknown,
  context: McpToolCallContext | undefined,
  pendingCallsOf: PendingCallsOf
): LedgerState | undefined {
  const caller = context?.caller?.trim() ?? ''
  if (caller !== '') {
    const runId = callerToRun.get(caller)
    const state = runId === undefined ? undefined : active.get(runId)
    if (state === undefined) return undefined
    return toolInScope(state.ledger, toolName) ? state : undefined
  }
  const matches: LedgerState[] = []
  for (const state of active.values()) {
    if (!toolInScope(state.ledger, toolName)) continue
    if (state.sessions.size === 0) continue
    for (const sessionId of state.sessions) {
      if (sessionHasPendingCall(pendingCallsOf(sessionId), toolName, args)) {
        matches.push(state)
        break
      }
    }
  }
  return matches.length === 1 ? matches[0] : undefined
}

/**
 * 把一把 MCP 工具包上预算与审计。不属于任何登记 run 的调用直接透传（连审计都不写）。
 */
export function wrapToolWithAnalysisBudget(tool: McpServerTool, input: WrappedToolInput): McpServerTool {
  const now = input.now ?? (() => Date.now())
  const pendingCallsOf: PendingCallsOf = input.pendingCallsOf ?? ((sessionId) => readDshSessionPendingToolCalls(sessionId))
  return {
    name: tool.name,
    description: tool.description,
    inputSchema: tool.inputSchema,
    call: async (args: unknown, context?: McpToolCallContext): Promise<McpToolCallResult> => {
      if (active.size === 0) return tool.call(args, context)
      const state = ledgerForCall(tool.name, args, context, pendingCallsOf)
      if (state === undefined) return tool.call(args, context)
      const startedAt = now()
      const admission = admit(state, tool.name)
      if (!admission.ok) {
        const result: McpToolCallResult = {
          isError: true,
          content: [{ type: 'text', text: REFUSED_TEXT }],
          structuredContent: { state: 'refused', failureCode: admission.code }
        }
        audit(input.log, state.ledger, tool.name, args, result, 0, 'refused-budget', admission.code)
        return result
      }
      try {
        const result = await tool.call(args, context)
        const failureCode = result.isError
          ? (typeof result.structuredContent?.failureCode === 'string' ? result.structuredContent.failureCode : 'tool-error')
          : undefined
        audit(input.log, state.ledger, tool.name, args, result, now() - startedAt, result.isError ? 'failed' : 'ok', failureCode)
        return result
      } catch (error) {
        const code = typeof (error as { code?: unknown } | null)?.code === 'string'
          ? String((error as { code: string }).code)
          : 'handler-error'
        audit(input.log, state.ledger, tool.name, args, undefined, now() - startedAt, 'failed', code)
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
