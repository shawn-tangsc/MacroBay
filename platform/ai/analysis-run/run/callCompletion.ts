/**
 * 「这次调用要不要留正文」的唯一判定（用户 2026-12-13 拍板）。
 *
 * 口径：成功的普通调用不留原文（正文已经结构化进摘要与素材表）；判读那六/七问（走
 * `analysisNewsRoundsIo` 那条记录器，不经过这里）照旧留；失败、修复、传输重试的正文一律留——
 * 事后要查的正是「第一次为什么被丢掉」。
 */

/** 调用记录口的窄形状（不绑整个 store）。 */
type CompletionPort = (input: Readonly<{
  id: string
  outputStatus: 'answered' | 'invalid-json' | 'transport-error' | 'cancelled'
  output?: unknown
  failureDetailCode?: string
  retainBodies?: boolean
  sessionId?: string
}>) => void

/** 一次结构化调用的结果，够判定「留不留正文」的那几项。 */
export type AnalysisCallCompletion = Readonly<{
  id: string
  ok: boolean
  /** 失败时模型调用层给的码（`invalid-json` / `cancelled` / 其它传输错误）。 */
  errorCode?: string
  callKind: 'initial' | 'repair' | 'transport-retry'
  /** 成功时的模型输出；失败时没有。 */
  output?: unknown
  /** 换段后实际发往的新 part sessionId（trace 透出）。 */
  sessionId?: string
}>

/**
 * 收尾一行调用记录。
 *
 * 只有「初次调用 + 成功」这一种可以不存正文：修复与传输重试的成功要留（那正是被查的那几次），
 * 失败一律留（连带题面一起留，题面在调用前就写好了）。
 */
export function completeAnalysisCall(complete: CompletionPort | undefined, call: AnalysisCallCompletion): void {
  if (complete === undefined) return
  complete({
    id: call.id,
    outputStatus: call.ok
      ? 'answered'
      : call.errorCode === 'cancelled' ? 'cancelled'
        : call.errorCode === 'invalid-json' ? 'invalid-json'
          : 'transport-error',
    ...(call.ok ? { output: call.output } : { failureDetailCode: call.errorCode }),
    ...(call.sessionId === undefined ? {} : { sessionId: call.sessionId }),
    ...(call.ok && call.callKind === 'initial' ? { retainBodies: false } : {})
  })
}

/** 会话计划那一轮：合并成功不留正文（它的结果就是随后并入 payload 的那份），拒收与缺口留着。 */
export function completeSessionPlanCall(complete: CompletionPort | undefined, input: Readonly<{ id: string; kind: 'merged' | 'rejected' | 'gap' }>): void {
  if (complete === undefined) return
  complete({
    id: input.id,
    outputStatus: input.kind === 'rejected' ? 'invalid-json' : input.kind === 'gap' ? 'transport-error' : 'answered',
    ...(input.kind === 'merged' ? { retainBodies: false } : {})
  })
}
