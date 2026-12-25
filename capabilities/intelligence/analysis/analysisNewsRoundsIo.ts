import type { StructuredModelMessage } from '@platform/ai/invocation/structuredModelInvocationTypes'
import { analysisDiagnosticLog } from '@platform/ai/analysis-run'

import { MARKET_ANALYSIS_ERROR_CODES } from '@capabilities/briefing/browser'

/**
 * 新闻判读的**逐调用留痕**（2026-12-11，用户看十二生肖殿全是「已跳过」后派工；#84 起单次输出+至多
 * 一次形状修复仍逐调用各落一行 io/日志）。
 *
 * 当天 31 条失败运行里，`mi_analysis_io` 一行都没有——因为新闻线走的是 `invokeText`，
 * 而那条新路径**从来没写过 io**（对话档写，四问档没写）。于是「四问到底发出去没有、每问多大、
 * 回了多少字」全是黑盒，只能靠运行行的时间戳猜。
 *
 * 这里补两件，都**不是闸门**、不改判据：
 * 1. 每一问先落一行 io（`callKind: 'dialogue'`）再调用，回来再回填状态与原文——失败也留；
 * 2. 每一问打一行日志（`MI_NEWS_ROUND`）：序号、提问字符数、回答字符数、失败码。
 *    走平台诊断口，`logs/app.log` 才收得到（裸 `console.log` 不进）。
 *
 * 为什么不改 `analysisNewsRoundsWiring`：那个文件正被别的线改（在途 +52 行）。
 * 把「谁去调用」和「调用怎么留痕」分开，接线一行都不用动——编排器把作者包一层再交出去。
 */
export type NewsRoundIoRecorder = Readonly<{
  begin: (input: Readonly<{
    analysisRunId: string
    callIndex: number
    callKind: 'dialogue'
    prompt: readonly StructuredModelMessage[]
    modelProviderId: string | null
    modelId: string | null
    timeoutMs: number
  }>) => { id: string }
  complete: (input: Readonly<{
    id: string
    outputStatus: 'answered' | 'transport-error'
    output?: string
    failureDetailCode?: string
    sessionId?: string
  }>) => void
}>

type RoundInvokeText = (request: Readonly<{
  taskId: string
  messages: readonly StructuredModelMessage[]
  timeoutMs?: number
  abortSignal?: AbortSignal
}>) => Promise<
  | Readonly<{ ok: true; text: string; modelId?: string; trace?: { sessionId?: string } }>
  | Readonly<{ ok: false; errorCode: string; detailCode?: string }>
>

/**
 * 把作者包一层：`invokeText` 每次调用都落 io 与日志，其余能力（`invoke`、`buildMessages`）原样透传。
 * 作者没有 `invokeText`（产品侧作者）时**原样返回**——那条路本来就不走四问。
 */
export function newsRoundsInvocationWithIo(
  invocation: unknown,
  input: Readonly<{
    runId: string
    io?: NewsRoundIoRecorder
    model?: Readonly<{ providerId?: string | null; modelId?: string | null }>
    timeoutMs: number
    /** 第一问回来时把实际会话（sessionId）与模型身份交给调用方，供运行行落 `author_session_id`。 */
    onSession?: (info: Readonly<{ sessionId?: string; modelId?: string }>) => void
  }>
): unknown {
  const source = invocation as { invokeText?: RoundInvokeText } | undefined
  const invokeText = source?.invokeText
  if (source === undefined || typeof invokeText !== 'function') return invocation
  let calls = 0
  return {
    ...source,
    invokeText: async (request: Parameters<RoundInvokeText>[0]): Promise<Awaited<ReturnType<RoundInvokeText>>> => {
      calls += 1
      const callIndex = calls
      const promptChars = request.messages.reduce((sum, message) => sum + message.content.length, 0)
      const recorder = input.io?.begin({
        analysisRunId: input.runId,
        callIndex,
        callKind: 'dialogue',
        prompt: [...request.messages],
        modelProviderId: input.model?.providerId ?? null,
        modelId: input.model?.modelId ?? null,
        timeoutMs: request.timeoutMs ?? input.timeoutMs
      })
      const answer = await invokeText(request)
      if (answer.ok) {
        input.onSession?.({
          ...(typeof answer.trace?.sessionId === 'string' && answer.trace.sessionId !== '' ? { sessionId: answer.trace.sessionId } : {}),
          ...(typeof answer.modelId === 'string' && answer.modelId !== '' ? { modelId: answer.modelId } : {})
        })
      }
      if (recorder !== undefined) {
        input.io?.complete({
          id: recorder.id,
          outputStatus: answer.ok ? 'answered' : 'transport-error',
          ...(answer.ok && answer.trace?.sessionId !== undefined ? { sessionId: answer.trace.sessionId } : {}),
          // 失败要留**具名原因**：`news-round:dsh-send-timeout` 能回答「没发出去还是没人答」。
          ...(answer.ok ? { output: answer.text } : { failureDetailCode: `news-round:${answer.detailCode ?? answer.errorCode}` })
        })
      }
      logNewsRound({
        runId: input.runId, taskId: request.taskId, q: callIndex, promptChars,
        answerChars: answer.ok ? answer.text.length : 0,
        ...(answer.ok ? {} : { code: answer.detailCode ?? answer.errorCode })
      })
      return answer
    }
  }
}

/** 逐调用日志：终端也打一份（headless / 定向用例），平台诊断口那份才进 `app.log`。 */
function logNewsRound(fields: Readonly<Record<string, unknown>>): void {
  const line = JSON.stringify({ marker: 'MI_NEWS_ROUND', ...fields })
  console.log(line)
  analysisDiagnosticLog()?.('info', 'news-round', { line })
}

/**
 * 四问的**失败码落在闭集上**：模型什么都没回 = `analysis-empty-answer`（读者看到「模型这次没有
 * 给出回答，请重试」），其余仍按 `analysis-provider-error`。原来的写法把所有原因都记成
 * provider-error，`news-no-output` 只活在明细码里，读者与通知都用不上。
 */
export function newsRoundsFailureCodeOf(errorCode: string): string {
  // 时效线不是模型故障：过时效的一单要在殿里读成「这条已经不新鲜了」，不是「模型报错」。
  if (errorCode === 'event-stale') return MARKET_ANALYSIS_ERROR_CODES.eventStale
  // 第一问缺标题与条目 id：预检就停（没有调用模型），是一个具名的入参失败。
  if (errorCode === 'news-input-missing') return MARKET_ANALYSIS_ERROR_CODES.newsInputMissing
  // 申猴第一问评分不够：停在第一问，是一个具名的「没继续」，不是模型故障。
  if (errorCode === 'news-score-below-threshold') return MARKET_ANALYSIS_ERROR_CODES.newsScoreBelowThreshold
  return errorCode === 'news-no-output' || errorCode === 'news-output-shape-invalid'
    ? MARKET_ANALYSIS_ERROR_CODES.emptyAnswer
    : MARKET_ANALYSIS_ERROR_CODES.providerError
}
