import type { StructuredModelMessage } from '@platform/ai/invocation/structuredModelInvocationTypes'

import { MARKET_ANALYSIS_ERROR_CODES } from '../../../contracts/marketAnalysisContracts'
import { marketAnalysisInvocationPolicy } from './analysisInvocationPolicy'
import { calendarEventQuestionSet } from './analysisSessionDialoguePrototype'
import { analysisModelVocabulary } from './analysisModelVocabulary'
import { buildAnalysisReferenceMap } from './analysisReferenceHandles'
import { runSessionOpenDialogue } from './analysisSessionDialogueRun'
import { calendarEventSlicesOf, renderSessionSliceLines, sessionOpenSlicesOf } from './analysisSessionDialogueSlices'
import { readableAnalysisName } from '../../../contracts/marketAnalysisReadableText'

/**
 * 盘口档把「五问一答」跑起来的那一段（用户 2026-12-06 17:3x / 18:4x）。
 *
 * 从 `analysisOrchestrator` 里抽出来：编排器只该决定「这一档走哪条路」，怎么把每一问的读数切片
 * 渲染成一行人话、每一问怎么落 io、日志记什么，都是这一件事自己的细节。
 *
 * 两件不许在这里悄悄改的事：
 * - 每一问**先落一行 io 再调用**（「有一个录一个」，失败也落）；
 * - 「过去 8 小时」那一问只许引用它自己那份读数（`sectionNumbers`），拿别的窗口冒充即拒收。
 */

type Fact = Readonly<{ metric: string; value: unknown; unit: string | null; observedAt: string | null; asOf?: string; subject?: string; sourceLabel?: string; factId?: string; evidenceRefId?: string | null }>

export type SessionDialogueOutcome =
  | Readonly<{
    kind: 'ok'
    narrative: Readonly<{ previous: string; judgement: string; expectation: string; plan: string; direction?: '偏多' | '偏空' | '震荡'; confidence?: '高' | '中' | '低' }>
    sessionPlan: Readonly<{ avoid: string; suggested: string }>
    /** 每一问原文（发布解读那档按问题 id 取用）。 */
    answers: Readonly<Partial<Record<string, string>>>
  }>
  | Readonly<{ kind: 'failed'; questionId: string; reason: string }>

export type SessionDialogueExecutionInput = Readonly<{
  runId: string
  asOf: string
  facts: readonly Fact[]
  evidenceRefs: readonly unknown[]
  language: 'zh-CN' | 'en-US'
  /** 走哪一套问题与切片：盘口（默认）或辰龙的发布解读。 */
  kind?: 'session-open' | 'calendar-event'
  /** 纯文本调用面：`invoke` 会按 JSON 解析，而 Q1–Q3 是散文（2026-12-06 真机那一档）。 */
  invokeText?: (request: Readonly<{ taskId: string; messages: readonly StructuredModelMessage[]; timeoutMs?: number; abortSignal?: AbortSignal }>) => Promise<{ ok: true; text: string } | { ok: false; errorCode: string }>
  io?: Readonly<{
    begin: (input: Readonly<{ analysisRunId: string; callIndex: number; callKind: 'dialogue'; prompt: readonly StructuredModelMessage[]; modelProviderId: string | null; modelId: string | null; timeoutMs: number }>) => { id: string }
    complete: (input: Readonly<{ id: string; outputStatus: 'answered' | 'transport-error'; output?: string }>) => void
  }>
  model?: Readonly<{ providerId: string | null; modelId: string | null }> | undefined
  signal: AbortSignal | undefined
  now: () => string
  log?: (line: string) => void
}>

export async function runSessionOpenDialogueForRun(input: SessionDialogueExecutionInput): Promise<SessionDialogueOutcome> {
  const { facts } = input
  const calendarEvent = input.kind === 'calendar-event'
  const slices = (calendarEvent
    ? calendarEventSlicesOf({ facts, asOf: input.asOf })
    : sessionOpenSlicesOf({ facts, asOf: input.asOf })).map(slice => ({
    ...slice,
    lines: renderSessionSliceLines({
      facts: slice.facts as readonly never[],
      factHandleById: buildAnalysisReferenceMap({ facts: facts as never, evidenceRefs: input.evidenceRefs as never }).factHandleById,
      evidenceHandleById: buildAnalysisReferenceMap({ facts: facts as never, evidenceRefs: input.evidenceRefs as never }).evidenceHandleById,
      metricName: (metric) => readableAnalysisName(analysisModelVocabulary, 'metric', metric),
      clock: (iso) => iso.slice(11, 16)
    })
  }))
  const dialogue = await runSessionOpenDialogue({
    ...(calendarEvent ? { questions: calendarEventQuestionSet } : {}),
    invoke: async ({ messages: asked, callIndex }) => {
      // 「有一个录一个」：每一问（含失败）先落一行 io，再返回文本。
      const io = input.io?.begin({
        analysisRunId: input.runId, callIndex, callKind: 'dialogue', prompt: [...asked],
        modelProviderId: input.model?.providerId ?? null, modelId: input.model?.modelId ?? null,
        timeoutMs: marketAnalysisInvocationPolicy.modelTimeoutMs
      })
      const answer = input.invokeText === undefined
        ? { ok: false as const, errorCode: 'text-invoker-missing' }
        : await input.invokeText({ taskId: input.runId, messages: [...asked], timeoutMs: marketAnalysisInvocationPolicy.modelTimeoutMs, abortSignal: input.signal })
      if (io) input.io?.complete({ id: io.id, outputStatus: answer.ok ? 'answered' : 'transport-error', ...(answer.ok ? { output: answer.text } : {}) })
      return answer
    },
    // 切片按**人话**渲染（一条一行）：模型不用从原始 JSON 里自己找数，消息体积也小一个量级。
    slices,
    // 每一问只许引用它自己那份读数：「过去 8 小时」拿 24 小时的数说成 8 小时，在这里红。
    sectionNumbers: Object.fromEntries(slices.map(slice => [slice.id, slice.facts.flatMap(fact => numbersIn(fact.value))])),
    language: input.language,
    snapshotNumbers: facts.flatMap(fact => numbersIn(fact.value)),
    now: () => Date.parse(input.now()),
    onAnswered: ({ questionId, ms, promptBytes, attempts, gapReason }) => (input.log ?? console.log)(JSON.stringify({
      marker: 'MI_ANALYSIS_DIALOGUE', analysisRunId: input.runId, questionId, ms, promptBytes, attempts,
      ...(gapReason === undefined ? {} : { gapReason })
    })),
    onGap: ({ questionId, reason, detail }) => (input.log ?? console.log)(JSON.stringify({
      marker: 'MI_ANALYSIS_DIALOGUE_GAP', analysisRunId: input.runId, questionId, reason,
      ...(detail === undefined ? {} : { detail })
    })),
    onRetry: ({ questionId, attempt, errorCode }) => (input.log ?? console.log)(JSON.stringify({
      marker: 'MI_ANALYSIS_DIALOGUE_RETRY', analysisRunId: input.runId, questionId, attempt, errorCode
    }))
  })
  if (dialogue.kind !== 'ok') return { kind: 'failed', questionId: dialogue.questionId, reason: dialogue.reason }
  return { kind: 'ok', narrative: dialogue.narrative, sessionPlan: dialogue.sessionPlan, answers: dialogue.answers }
}

/**
 * 一条事实的数值里能读出哪些数：数字照收，字符串里的数（「+12.6 点」这种）抽出来。
 * 只用于「这一问不许引用别的窗口的数」这一步，不写库、不上屏。
 */
function numbersIn(value: unknown): number[] {
  if (typeof value === 'number') return [value]
  if (typeof value === 'string') return [...value.matchAll(/-?\d+(?:\.\d+)?/gu)].map(match => Number(match[0]))
  return []
}

/**
 * 五问失败的原因码：**按原因给码，不按形状给码**。
 *
 * 2026-12-06 19:2x 真机：第一问超时，界面却显示「模型输出格式不符合要求」——原因是这里一律写了
 * `invalidOutputSchema`。超时/空回答/传输错误各有各的码，读者看到的句子才对得上事实。
 */
export function dialogueFailureCodeOf(reason: string): string {
  if (reason === 'timeout') return MARKET_ANALYSIS_ERROR_CODES.timeout
  if (reason === 'empty-answer') return MARKET_ANALYSIS_ERROR_CODES.emptyAnswer
  if (reason === 'number-not-traced') return MARKET_ANALYSIS_ERROR_CODES.missingEvidence
  if (reason === 'model-not-ready' || reason === 'text-invoker-missing') return MARKET_ANALYSIS_ERROR_CODES.providerNotReady
  return MARKET_ANALYSIS_ERROR_CODES.providerError
}
