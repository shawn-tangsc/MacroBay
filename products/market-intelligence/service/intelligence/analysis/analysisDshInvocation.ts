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
  /**
   * 这次运行落在哪条会话上（`startFreshPart` 的结果，按 taskId 记住）。
   *
   * 为什么必须新开：子鼠那个 bot 的会话里留着**旧问法**跑出来的正文，模型会照着旧口气写
   * （2026-12-07 真机：配置里已禁「这一拍」，正文仍然写「这一拍只有加密这两条线有读数」）；
   * 同一份会话被不同模块共用还会互相串口气（寅虎的话跑到子鼠里）。
   *
   * `undefined` 有两种意思，靠 `freshPartSeen` 分开：**还没开过** vs **开不了、退回前台 part**。
   * 开不了不判死这一跑（旧平台没有这个口），但只有「开过且成功」才把 sessionId 传下去。
   */
  const freshParts = new Map<string, string | undefined>()
  async function freshPartOf(runtime: DshAnalysisRuntime, taskId: string): Promise<string | undefined> {
    if (freshParts.has(taskId)) return freshParts.get(taskId)
    const started = await runtime.port.startFreshPart?.({ botId: runtime.botId }).catch(() => undefined)
    const sessionId = started?.state === 'started' ? started.sessionId : undefined
    freshParts.set(taskId, sessionId)
    return sessionId
  }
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
    | Readonly<{ ok: false; errorCode: NonNullable<SafeModelInvocationTrace['errorCode']>; trace: SafeModelInvocationTrace }>
  > => {
    const startedAt = now()
    const runtime = await deps.resolveRuntime().catch(() => undefined)
    if (runtime === undefined) return { ok: false, errorCode: 'model-not-ready', trace: traceOf(request.taskId, startedAt, undefined) }
    const sessionId = await freshPartOf(runtime, request.taskId)
    let result
    try {
      result = await runtime.port.invoke({
        botId: runtime.botId,
        ...(sessionId === undefined ? {} : { sessionId }),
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
      const code = result.outcome.state === 'timeout' ? 'timeout'
        : result.outcome.state === 'unavailable' ? 'model-not-ready'
          : 'provider-error'
      return { ok: false, errorCode: code, trace: traceOf(request.taskId, startedAt, runtime.botId, code) }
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
      const sessionId = await freshPartOf(runtime, request.taskId)
      let result
      try {
        result = await runtime.port.invoke({
          botId: runtime.botId,
          ...(sessionId === undefined ? {} : { sessionId }),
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
