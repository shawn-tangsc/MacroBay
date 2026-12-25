import { analysisDiagnosticLog } from '@platform/ai/analysis-run/run/diagnosticLog'
import { analysisToolAuditOf } from '@platform/ai/analysis-run/run/toolBudget'
import type { StructuredModelTaskRequest, StructuredModelTaskResult, SafeModelInvocationTrace, StructuredModelMessage } from '@platform/ai/invocation/structuredModelInvocationTypes'
import { conversationLane } from '@platform/ai/conversation-lane/conversationLane'

import type { InvocationPort } from '@platform/ai/agent/capabilities/invocation'
import {
  bindAnalysisToolLedgerBot,
  bindAnalysisToolLedgerSession,
  freshPartBeforeRunEnabled,
  roleKeyOfDshBotId,
  startFreshPartBeforeTask
} from '@platform/ai/agent/capabilities/runtime'
import { analysisRunStallPolicy } from '@platform/ai/analysis-run/run/staleness'

/**
 * 让 DSH 生肖 bot 充当「分析作者」（用户 2026-12-06：把 AI 分析按模块拆到预制的生肖 bot 上）。
 *
 * 这里**复用平台现成的结构化调用契约**（`StructuredModelTaskRequest` →
 * `StructuredModelTaskResult`），所以 orchestrator 后面那套 JSON 解析、六块校验、修复环、
 * 失败归因一格不用改：换的只是「谁产出这段 JSON」。
 *
 * 三条口径：
 * 1. **输入就是这次运行自己的冻结快照**（由调用方拼进 messages），这一层不读库、不补数据；
 * 2. **DSH 起不来不静默退回本地**：返回 `model-not-ready`（平台闭集里的码，分析侧据此落具名失败），
 *    调用方一律不看「有没有本地兜底」；
 * 3. 正文必须是 JSON：`invalid-json` 原样交给现有修复环，不当成成功。
 */
/** 给生肖 bot 的任务消息输入（编排器按这次运行填）。 */
export type AnalysisInvocationTaskMessageInput = Readonly<{
  task: Readonly<{ role: string; slot?: string; asOf: string; dataCutoff?: string; language: 'zh-CN' | 'en-US'; trigger: string }>
  facts: readonly unknown[]
  evidenceRefs: readonly unknown[]
  taskRules?: readonly string[]
}>

export type AnalysisInvocation = Readonly<{
  invoke: <TOutput>(request: StructuredModelTaskRequest<TOutput>) => Promise<StructuredModelTaskResult<TOutput>>
  /** 纯文本调用（2026-12-09 热点逐问用）：与 invoke 共用模型解析/超时/取消，只回原文。 */
  invokeText: (request: Readonly<{
    taskId: string
    messages: readonly StructuredModelMessage[]
    timeoutMs?: number
    abortSignal?: AbortSignal
  }>) => Promise<
    | Readonly<{ ok: true; text: string; providerId: string; modelId: string; trace: SafeModelInvocationTrace }>
    | Readonly<{ ok: false; errorCode: NonNullable<SafeModelInvocationTrace['errorCode']>; trace: SafeModelInvocationTrace }>
  >
  /**
   * 这一次的**任务消息**：只有任务、冻结核据与输出契约，**没有产品侧人设/导读**
   * （人设归 bot 自己的 SKILL.md，用户 2026-12-06）。编排器优先用它替代 `line.buildMessages`。
   */
  buildMessages: (input: AnalysisInvocationTaskMessageInput) => StructuredModelMessage[]
  /**
   * 把**一次工作**整段放进该 bot 的会话车道（2026-12-09 裁定 §H）：
   * 同一 DSH 会话一次只跑一件工作，跨会话互不阻塞。多问链必须走这里，
   * 否则另一条新闻的 q1 会插进本条的 q4 与 q5 之间（2026-12-15 真库三条串台）。
   */
  runInConversationLane: <T>(workKey: string, task: () => Promise<T>) => Promise<T>
}>

export type AnalysisInvocationRuntime = Readonly<{ port: InvocationPort; botId: string }>

const PROVIDER_ID = 'dsh'

/** 一份请求变成**一条**给 bot 的消息：系统规则在上，实测数据在下（bot 端不需要多轮历史）。 */
export function analysisPromptOf(messages: readonly StructuredModelMessage[]): string {
  return messages.map((message) => message.content).join('\n\n')
}

export function createAnalysisInvocation(deps: Readonly<{
  resolveRuntime: () => Promise<AnalysisInvocationRuntime | undefined>
  timeoutMs: number
  /**
   * 任务消息拼装（题面与输出契约归能力/产品）：平台只调用，不认识具体档位的提示词。
   */
  buildTaskMessages: (input: AnalysisInvocationTaskMessageInput) => readonly StructuredModelMessage[]
  /**
   * 这条分析档允许自动放行的工具（缺省不传＝沿用该 bot 自己那套，行为一字不变）。
   * 名单由 `analysisDshAllowedTools.ts` 一处决定：今天只有宏观那档（辰龙）拿到联网两件。
   */
  allowedTools?: readonly string[]
  /**
   * 每个新任务开始前先换一段干净 part（用户 2026-12-12 起，2026-12-24 扩到全部作者）。
   * 只在该 run 的**第一次调用前**做一次；四问中途不换。默认开，环境变量只作全角色回滚开关；
   * 显式 false 也可关。换段忙时由端口排队等当前轮结束；换段没换成 → 这一单具名失败、不落旧 part
   * （用户 2026-12-25）。
   */
  freshPartBeforeRun?: boolean
  now?: () => number
}>): AnalysisInvocation {
  const now = deps.now ?? (() => Date.now())
  // 同一次运行会有首轮、修复轮：幂等键带上轮次，重试同一轮才命中同一个 key。
  const turns = new Map<string, number>()
  // `modelId` 就是这次写它的那只 bot 的 session id：运行行据此记下「谁写的」。
  const traceOf = (
    taskId: string, startedAt: number, botId: string | undefined,
    errorCode?: SafeModelInvocationTrace['errorCode'], sessionId?: string
  ): SafeModelInvocationTrace => ({
    taskId, providerId: PROVIDER_ID, ...(botId === undefined ? {} : { modelId: botId }),
    ...(sessionId === undefined ? {} : { sessionId }), durationMs: now() - startedAt,
    ...(errorCode === undefined ? {} : { errorCode })
  })
  const failure = <TOutput>(
    taskId: string, startedAt: number, errorCode: NonNullable<SafeModelInvocationTrace['errorCode']>,
    botId?: string, sessionId?: string
  ): StructuredModelTaskResult<TOutput> =>
    ({ ok: false, errorCode, trace: traceOf(taskId, startedAt, botId, errorCode, sessionId) })

  /**
   * 工具预算的对账（用户 2026-12-12）：DSH 的 agent 回路不归我们，硬挡在 MCP 工具处理器，
   * 这里只做两件——一次调用留一行审计、超预算留一条具名告警。
   *
   * 入参与结果不在这条通道上（`toolCalls` 只有名字与 id），所以那两个字段写 `absent`，
   * 不拿空串或「未知」充当内容。
   */
  const logToolCalls = (taskId: string, runId: string, calls: readonly Readonly<{ name: string; callId: string | null }>[]): void => {
    if (calls.length === 0) return
    const sink = analysisDiagnosticLog()
    const emit = (level: 'info' | 'warn', event: string, fields: Record<string, unknown>): void => {
      if (sink === undefined) console.log(JSON.stringify({ marker: event, ...fields }))
      else sink(level, event, fields)
    }
    for (const call of calls) emit('info', 'MI_ANALYSIS_TOOL_CALL', { taskId, runId, tool: call.name, callId: call.callId ?? 'absent', args: 'absent', result: 'absent' })
    const audit = analysisToolAuditOf(calls)
    if (audit.overrunCodes.length > 0) {
      emit('warn', 'MI_ANALYSIS_TOOL_BUDGET_OVERRUN', { taskId, runId, total: audit.total, byTool: audit.byTool, codes: audit.overrunCodes })
    }
  }

  /**
   * 多问链的 taskId 是 `${runId}:q1`、`:q2`……；**按 runId 记账**，不能按 taskId
   * （按 taskId 会在链中间换掉会话，后几问失去前文——2026-12-13 真库三条寒暄的根因）。
   */
  const runKeyOf = (taskId: string): string => /^(.+?):q\d+(?::r)?$/.exec(taskId)?.[1] ?? taskId

  /**
   * 把这次调用真正在用的 bot / 会话绑到分析 run 的工具预算账上（2026-12-25）。
   * 角色键优先（`zodiac-monkey` 这类，和 DSH 预设/花名册一致）；拿不到就用 botId。
   * 换段失败/关闭时没有新 sessionId，按 DSH 发送口同一规则（`sessionId ?? botId`）把
   * `runtime.botId` 绑上——否则 `sessions` 为空、MCP 又不带 caller 头，预算整段失效。
   */
  const bindToolLedgerToCall = (taskId: string, runtime: AnalysisInvocationRuntime, sessionId: string | undefined): void => {
    const runKey = runKeyOf(taskId)
    const caller = roleKeyOfDshBotId(runtime.botId) ?? runtime.botId
    bindAnalysisToolLedgerBot(runKey, caller)
    bindAnalysisToolLedgerSession(runKey, sessionId ?? runtime.botId)
  }

  const logFreshPart = (fields: Record<string, unknown>, level: 'info' | 'warn' = 'info'): void => {
    const sink = analysisDiagnosticLog()
    if (sink === undefined) console.log(JSON.stringify({ marker: 'MI_DSH_FRESH_PART', ...fields }))
    else sink(level, 'MI_DSH_FRESH_PART', fields)
  }

  /**
   * 一次工作占住运行时真正在用的那条会话，整段跑完再放。
   *
   * 取不到运行时就没有「同一会话」可串：照旧执行，每一问会自己具名失败（`model-not-ready`）。
   * 租期取产品自己的卡死判据，不再凭空写一个数字。
   */
  const runInConversationLane = async <T>(workKey: string, task: () => Promise<T>): Promise<T> => {
    const runtime = await deps.resolveRuntime().catch(() => undefined)
    if (runtime === undefined) return task()
    const { value } = await conversationLane.run({
      laneKey: runtime.botId,
      workKey,
      leaseMs: analysisRunStallPolicy.stalledAfterMs
    }, task)
    return value
  }

  /**
   * 下一单开始前换干净 part：只在该 run 的整条链开始后、第一问前换一次；链中间一律不换。
   * 成功/跳过/失败都记一行 `MI_DSH_FRESH_PART`；忙在端口里排队等当前轮结束，换段没换成
   * （含等到上限仍忙、被别的链占着、抛错）→ 返回 ok:false，这一单具名失败、**不落旧 part**
   * （用户 2026-12-25）。回滚开关关闭或固定角色时才不换段、按旧口径继续。
   */
  type FreshPartGate =
    | Readonly<{ ok: true; sessionId?: string }>
    | Readonly<{ ok: false; code: string }>
  const ensureFreshPartBeforeRun = async (taskId: string, runtime: AnalysisInvocationRuntime): Promise<FreshPartGate> => {
    if (deps.freshPartBeforeRun === false) return { ok: true }
    if (deps.freshPartBeforeRun === undefined && !freshPartBeforeRunEnabled(globalThis.process.env)) return { ok: true }
    const runKey = runKeyOf(taskId)
    const fresh = await startFreshPartBeforeTask({
      port: runtime.port,
      botId: runtime.botId,
      runId: runKey,
      log: (level, _event, fields) => logFreshPart(fields, level)
    })
    // 换段失败（含等到上限仍是 busy）：这一单具名失败，**不拿旧 part 跑**（用户 2026-12-25）。
    if (fresh.state === 'failed') return { ok: false, code: fresh.code ?? 'fresh-part-failed' }
    return fresh.sessionId === undefined ? { ok: true } : { ok: true, sessionId: fresh.sessionId }
  }

  /**
   * 只发送、只取回**文本**：盘口五问的 Q1–Q3 要的是人话，`invoke` 会按 JSON 解析并把散文判成
   * invalid-json（2026-12-06 真机：Q1 挂在 dialogue-previous:invalid-json）。这一档不解析 JSON。
   */
  const sendText = async (request: Readonly<{ taskId: string; messages: readonly StructuredModelMessage[]; timeoutMs?: number; abortSignal?: AbortSignal }>): Promise<
    Readonly<{ ok: true; text: string; providerId: string; modelId: string; trace: SafeModelInvocationTrace }>
    | Readonly<{
      ok: false
      errorCode: NonNullable<SafeModelInvocationTrace['errorCode']>
      /**
       * DSH 那一侧的真实码（`dsh-send-timeout` / `dsh-not-ready` / `dsh-model-quota`…）。
       * 读者文案只认平台的闭集 `errorCode`，但**写进 io 的那一栏要用这个**——
       * 全都糊成 `provider-error` 的话，事后还是查不出是没发出去、还是发出去了没人答
       * （用户 2026-12-08：io 只有 `transport-error` 这个粗状态）。
       */
      detailCode?: string
      trace: SafeModelInvocationTrace
    }>
  > => {
    const startedAt = now()
    const runtime = await deps.resolveRuntime().catch(() => undefined)
    if (runtime === undefined) return { ok: false, errorCode: 'model-not-ready', trace: traceOf(request.taskId, startedAt, undefined) }
    const freshPart = await ensureFreshPartBeforeRun(request.taskId, runtime)
    if (!freshPart.ok) {
      return {
        ok: false, errorCode: 'provider-error', detailCode: `fresh-part-failed:${freshPart.code}`,
        trace: traceOf(request.taskId, startedAt, runtime.botId, 'provider-error', undefined)
      }
    }
    const freshSessionId = freshPart.sessionId
    bindToolLedgerToCall(request.taskId, runtime, freshSessionId)
    let result
    try {
      result = await runtime.port.invoke({
        botId: runtime.botId,
        ...(freshSessionId === undefined ? {} : { sessionId: freshSessionId }),
        // 换段已在本次 task 的第一次调用前做过；这里只发消息，四问中途不再换。
        idempotencyKey: `text:${request.taskId}:${request.messages.length}:${startedAt}`,
        text: analysisPromptOf(request.messages as StructuredModelMessage[]),
        timeoutMs: request.timeoutMs ?? deps.timeoutMs,
        ...(deps.allowedTools === undefined ? {} : { allowedTools: deps.allowedTools }),
        ...(request.abortSignal === undefined ? {} : { signal: request.abortSignal })
      })
    } catch {
      return { ok: false, errorCode: 'model-not-ready', trace: traceOf(request.taskId, startedAt, undefined, undefined, freshSessionId) }
    }
    if (result.outcome.state !== 'completed') {
      // 「还没起好」不是模型写错：读者要做的是稍后重试（`model-not-ready`），
      // 其余按 `provider-error`——真实原因由 `detailCode` 带进 io，不在这里合并。
      const code = result.outcome.state === 'timeout' ? 'timeout'
        : result.outcome.state === 'unavailable' ? 'model-not-ready'
          : result.outcome.state === 'failed' && result.outcome.code === 'dsh-not-ready' ? 'model-not-ready'
            : 'provider-error'
      const detailCode = result.outcome.state === 'running' || result.outcome.state === 'waiting-human'
        ? undefined
        : result.outcome.code
      return {
        ok: false, errorCode: code, ...(detailCode === undefined ? {} : { detailCode }),
        trace: traceOf(request.taskId, startedAt, runtime.botId, code, freshSessionId)
      }
    }
    // 用量埋点（用户 2026-12-10）：快照里能拿到什么就记什么；拿不到写 absent，不编 0。
    // 这是「238M 花在哪」的唯一原始依据——历史累积与工具轮次得靠它分辨。
    // 这份端口类型是收窄过的（只声明分析用得到的两三个方法）：读取用量走可选能力探测，
    // 没有这个方法就记 absent——不为了埋点去扩端口契约。
    const progressReader = (runtime.port as { readProgress?: (runId: string) => Promise<Readonly<{ events: number; usage: number | null }> | undefined> }).readProgress
    const progress = progressReader === undefined ? undefined : await progressReader(result.runId).catch(() => undefined)
    {
      // 走平台日志口才进 `app.log`：裸 console.log 在真实应用里等于没记（2026-12-11 教训）。
      const fields = {
        taskId: request.taskId, runId: result.runId,
        fieldNames: result.fieldNames,
        toolCalls: result.toolCalls === undefined ? 'absent' : result.toolCalls.length,
        events: progress?.events ?? 'absent',
        usage: progress?.usage ?? 'absent',
        durationMs: now() - startedAt
      }
      const sink = analysisDiagnosticLog()
      if (sink === undefined) console.log(JSON.stringify({ marker: 'MI_DSH_RUN_USAGE', ...fields }))
      else sink('info', 'MI_DSH_RUN_USAGE', fields)
    }
    logToolCalls(request.taskId, result.runId, result.toolCalls ?? [])
    return {
      ok: true, text: result.outcome.text, providerId: PROVIDER_ID, modelId: runtime.botId,
      trace: traceOf(request.taskId, startedAt, runtime.botId, undefined, freshSessionId)
    }
  }

  return Object.freeze({
    buildMessages: (input: AnalysisInvocationTaskMessageInput): StructuredModelMessage[] => [...deps.buildTaskMessages(input)],
    invokeText: sendText,
    runInConversationLane,
    invoke: async <TOutput>(request: StructuredModelTaskRequest<TOutput>): Promise<StructuredModelTaskResult<TOutput>> => {
      const startedAt = now()
      const runtime = await deps.resolveRuntime().catch(() => undefined)
      if (runtime === undefined) return failure<TOutput>(request.taskId, startedAt, 'model-not-ready')
      const freshPart = await ensureFreshPartBeforeRun(request.taskId, runtime)
      if (!freshPart.ok) {
        return failure<TOutput>(request.taskId, startedAt, 'provider-error', runtime.botId)
      }
      const freshSessionId = freshPart.sessionId
      bindToolLedgerToCall(request.taskId, runtime, freshSessionId)
      const turn = (turns.get(request.taskId) ?? 0) + 1
      turns.set(request.taskId, turn)
      let result
      try {
        result = await runtime.port.invoke({
          botId: runtime.botId,
          ...(freshSessionId === undefined ? {} : { sessionId: freshSessionId }),
          // 换段已在本次 task 的第一次调用前做过；这里只发消息，四轮中途不再换。
          idempotencyKey: `analysis:${request.taskId}:${turn}`,
          text: analysisPromptOf(request.messages),
          timeoutMs: deps.timeoutMs,
          ...(deps.allowedTools === undefined ? {} : { allowedTools: deps.allowedTools }),
          ...(request.abortSignal === undefined ? {} : { signal: request.abortSignal })
        })
      } catch {
        // 端口只抛「连调用都没发出去」这一类：按未就绪处理，别伪装成模型写错。
        return failure<TOutput>(request.taskId, startedAt, 'model-not-ready', runtime.botId, freshSessionId)
      }
      if (result.outcome.state !== 'completed') {
        const code = result.outcome.state === 'timeout' ? 'timeout'
          : result.outcome.state === 'unavailable' ? 'model-not-ready'
            : 'provider-error'
        return failure<TOutput>(request.taskId, startedAt, code, runtime.botId, freshSessionId)
      }
      let parsed: unknown
      try {
        parsed = JSON.parse(result.outcome.text)
      } catch {
        return failure<TOutput>(request.taskId, startedAt, 'invalid-json', runtime.botId, freshSessionId)
      }
      let output: TOutput
      try {
        output = request.parse(parsed)
      } catch {
        return failure<TOutput>(request.taskId, startedAt, 'schema-validation-failed', runtime.botId, freshSessionId)
      }
      logToolCalls(request.taskId, result.runId, result.toolCalls ?? [])
      return {
        ok: true, output, providerId: PROVIDER_ID, modelId: runtime.botId,
        trace: traceOf(request.taskId, startedAt, runtime.botId, undefined, freshSessionId)
      }
    }
  })
}
