import { analysisDiagnosticLog } from './analysisDiagnosticLog'
import type { StructuredModelTaskRequest, StructuredModelTaskResult, SafeModelInvocationTrace, StructuredModelMessage } from '@platform/ai/invocation/structuredModelInvocationTypes'

import { buildDshAnalysisTaskMessages } from './analysisDshTaskMessage'
import type { DshInvocationPort } from '@platform/desktop/main/dsh/dshInvocationPort'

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
export type DshTaskMessageInput = Readonly<{
  task: Readonly<{ role: string; slot?: string; asOf: string; dataCutoff?: string; language: 'zh-CN' | 'en-US'; trigger: string }>
  facts: readonly unknown[]
  evidenceRefs: readonly unknown[]
  taskRules?: readonly string[]
}>

export type DshAnalysisInvocation = Readonly<{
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
  buildMessages: (input: DshTaskMessageInput) => StructuredModelMessage[]
}>

export type DshAnalysisRuntime = Readonly<{ port: DshInvocationPort; botId: string }>

const PROVIDER_ID = 'dsh'

/** 一份请求变成**一条**给 bot 的消息：系统规则在上，实测数据在下（bot 端不需要多轮历史）。 */
export function dshPromptOf(messages: readonly StructuredModelMessage[]): string {
  return messages.map((message) => message.content).join('\n\n')
}

export function createDshAnalysisInvocation(deps: Readonly<{
  resolveRuntime: () => Promise<DshAnalysisRuntime | undefined>
  timeoutMs: number
  /**
   * 这条分析档允许自动放行的工具（缺省不传＝沿用该 bot 自己那套，行为一字不变）。
   * 名单由 `analysisDshAllowedTools.ts` 一处决定：今天只有宏观那档（辰龙）拿到联网两件。
   */
  allowedTools?: readonly string[]
  now?: () => number
}>): DshAnalysisInvocation {
  const now = deps.now ?? (() => Date.now())
  // 同一次运行会有首轮、修复轮：幂等键带上轮次，重试同一轮才命中同一个 key。
  const turns = new Map<string, number>()
  // `modelId` 就是这次写它的那只 bot 的 session id：运行行据此记下「谁写的」。
  const traceOf = (taskId: string, startedAt: number, botId: string | undefined, errorCode?: SafeModelInvocationTrace['errorCode']): SafeModelInvocationTrace => ({
    taskId, providerId: PROVIDER_ID, ...(botId === undefined ? {} : { modelId: botId }), durationMs: now() - startedAt,
    ...(errorCode === undefined ? {} : { errorCode })
  })
  const failure = <TOutput>(taskId: string, startedAt: number, errorCode: NonNullable<SafeModelInvocationTrace['errorCode']>, botId?: string): StructuredModelTaskResult<TOutput> =>
    ({ ok: false, errorCode, trace: traceOf(taskId, startedAt, botId, errorCode) })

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
    let result
    try {
      result = await runtime.port.invoke({
        botId: runtime.botId,
        // **不主动开新 part**（用户 2026-12-05 的结论，2026-12-08 复查）：`new-part` 只是溢出恢复，
        // 由 DSH 自己在上下文满时切段；主动调它会在没溢出时直接失败（`dsh-new-part-failed`），
        // 然后第一问白等到超时——2026-12-07 21:5x 起每 15 分钟一条「模型调用超时」就是这么来的。
        // 落到 bot 当前那段会话上，口气隔离交给提示词与配置，不拿开新段当开关。
        idempotencyKey: `text:${request.taskId}:${request.messages.length}:${startedAt}`,
        text: dshPromptOf(request.messages as StructuredModelMessage[]),
        timeoutMs: request.timeoutMs ?? deps.timeoutMs,
        ...(deps.allowedTools === undefined ? {} : { allowedTools: deps.allowedTools }),
        ...(request.abortSignal === undefined ? {} : { signal: request.abortSignal })
      })
    } catch {
      return { ok: false, errorCode: 'model-not-ready', trace: traceOf(request.taskId, startedAt, undefined) }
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
        trace: traceOf(request.taskId, startedAt, runtime.botId, code)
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
    return { ok: true, text: result.outcome.text, providerId: PROVIDER_ID, modelId: runtime.botId, trace: traceOf(request.taskId, startedAt, runtime.botId) }
  }

  return Object.freeze({
    buildMessages: (input: DshTaskMessageInput): StructuredModelMessage[] => [...buildDshAnalysisTaskMessages(input)],
    invokeText: sendText,
    invoke: async <TOutput>(request: StructuredModelTaskRequest<TOutput>): Promise<StructuredModelTaskResult<TOutput>> => {
      const startedAt = now()
      const runtime = await deps.resolveRuntime().catch(() => undefined)
      if (runtime === undefined) return failure<TOutput>(request.taskId, startedAt, 'model-not-ready')
      const turn = (turns.get(request.taskId) ?? 0) + 1
      turns.set(request.taskId, turn)
      let result
      try {
        result = await runtime.port.invoke({
          botId: runtime.botId,
          // 不主动开新 part（同 `sendText`：`new-part` 只是溢出恢复，主动调会在没溢出时失败）。
          idempotencyKey: `analysis:${request.taskId}:${turn}`,
          text: dshPromptOf(request.messages),
          timeoutMs: deps.timeoutMs,
          ...(deps.allowedTools === undefined ? {} : { allowedTools: deps.allowedTools }),
          ...(request.abortSignal === undefined ? {} : { signal: request.abortSignal })
        })
      } catch {
        // 端口只抛「连调用都没发出去」这一类：按未就绪处理，别伪装成模型写错。
        return failure<TOutput>(request.taskId, startedAt, 'model-not-ready')
      }
      if (result.outcome.state !== 'completed') {
        const code = result.outcome.state === 'timeout' ? 'timeout'
          : result.outcome.state === 'unavailable' ? 'model-not-ready'
            : 'provider-error'
        return failure<TOutput>(request.taskId, startedAt, code, runtime.botId)
      }
      let parsed: unknown
      try {
        parsed = JSON.parse(result.outcome.text)
      } catch {
        return failure<TOutput>(request.taskId, startedAt, 'invalid-json', runtime.botId)
      }
      let output: TOutput
      try {
        output = request.parse(parsed)
      } catch {
        return failure<TOutput>(request.taskId, startedAt, 'schema-validation-failed', runtime.botId)
      }
      return { ok: true, output, providerId: PROVIDER_ID, modelId: runtime.botId, trace: traceOf(request.taskId, startedAt, runtime.botId) }
    }
  })
}
