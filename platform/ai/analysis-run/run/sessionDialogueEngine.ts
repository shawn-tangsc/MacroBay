import type { StructuredModelMessage } from '@platform/ai/invocation/structuredModelInvocationTypes'
import type { AnalysisSessionNarrative } from '../contracts/sessionDialogue'

import type {
  AnalysisSelfReviewContext,
  AnalysisSelfReviewOutcome
} from '../contracts/hooks'
import type { AnalysisRun } from '../contracts/analysisRun'
import { ANALYSIS_ERROR_CODES, type AnalysisErrorCode } from '../contracts/analysisErrorCodes'
import { buildAnalysisReferenceMap } from '../prompt/referenceHandles'
import { profileSlicesOf, renderSessionSliceLines, type SessionSliceFamily } from '../prompt/sessionDialogueSlices'
import type { AnalysisSelfReviewInvokeText } from '../validation/selfReview'
import {
  runSessionDialogue,
  type SessionDialogueQuestion,
  type SessionDialogueResult
} from './sessionDialogueRun'

/**
 * 通用多轮对话引擎（第 2 类「多轮会话/档位」块）。
 *
 * 只做通用一段：按 profile.questions 逐问、按白名单切读数、拼消息、调模型、落 io、
 * 收尾调注入的自审钩子。档位/题面由调用方注入的 profile 提供（能力公开入口聚合），
 * 领域可读名、触发读数文案、自审钩子都由调用方注入；平台不 import 能力或产品代码。
 */

export type SessionDialogueEngineQuestion = SessionDialogueQuestion & Readonly<{
  metrics: readonly string[]
  subjects?: readonly string[]
  recentEvents?: boolean
  family?: SessionSliceFamily
  fatal?: boolean
}>

export type SessionDialogueEngineProfile = Readonly<{
  id: string
  questions: readonly SessionDialogueEngineQuestion[]
  /** 本档声明的动作问 / 方向问题 id；缺席＝本档没有这两问（不落旧默认）。 */
  chipQuestionId?: string | null
  planQuestionId?: string | null
  /** 本档声明的读者面 narrative 段；缺席＝沿用旧四段默认。 */
  narrative?: Readonly<{
    sections: readonly Readonly<{ key: string; from: readonly string[] }>[]
  }>
}>

export type SessionDialogueEngineFact = Readonly<{
  metric: string
  value: unknown
  unit?: string | null
  observedAt?: string | null
  asOf?: string
  subject?: string
  sourceLabel?: string
  factId?: string
  evidenceRefId?: string | null
}>

export type SessionDialogueInvokeText = (
  request: Readonly<{
    taskId: string
    messages: readonly StructuredModelMessage[]
    timeoutMs?: number
    abortSignal?: AbortSignal
  }>
) => Promise<
  | Readonly<{ ok: true; text: string; modelId?: string; trace?: { sessionId?: string } }>
  | Readonly<{ ok: false; errorCode: string; detailCode?: string }>
>

export type SessionDialogueSelfReviewRecord = Readonly<{
  verdict: 'pass' | 'fixed' | 'unresolved'
  issueCount: number
  correctedCount: number
  notes?: string
}>

export type SessionDialogueSelfReviewHook = (
  input: AnalysisSelfReviewContext & Readonly<{ invokeText?: AnalysisSelfReviewInvokeText }>
) => AnalysisSelfReviewOutcome | undefined | Promise<AnalysisSelfReviewOutcome | undefined>

export type SessionDialogueEngineInput = Readonly<{
  runId: string
  asOf: string
  profile: SessionDialogueEngineProfile
  facts: readonly SessionDialogueEngineFact[]
  evidenceRefs: readonly unknown[]
  language: 'zh-CN' | 'en-US'
  invokeText?: SessionDialogueInvokeText
  io?: Readonly<{
    begin: (input: Readonly<{ analysisRunId: string; callIndex: number; callKind: 'dialogue'; prompt: readonly StructuredModelMessage[]; modelProviderId: string | null; modelId: string | null; timeoutMs: number }>) => { id: string }
    complete: (input: Readonly<{ id: string; outputStatus: 'answered' | 'transport-error'; output?: string; failureDetailCode?: string; retainBodies?: boolean; sessionId?: string }>) => void
  }>
  model?: Readonly<{ providerId: string | null; modelId: string | null }> | undefined
  signal: AbortSignal | undefined
  now: () => string
  timeZone?: () => string
  timeoutMs: number
  triggerBrief?: readonly string[]
  triggerBriefGap?: string
  triggerBriefQuestionIds?: readonly string[]
  manualBrief?: readonly string[]
  /** 指标键 → 读者可读名（能力词表由调用方注入）。 */
  metricName: (metric: string) => string | null | undefined
  /** 事实的值 → 读者可读词（档位词由调用方注入）。 */
  valueName?: (metric: string, value: unknown) => string | undefined
  /** 方向词闭集（芯片解析与题面同源，由调用方注入）。 */
  directionTerms: readonly string[]
  /** 自审回合（能力的 selfReview 钩子由调用方注入）。 */
  selfReview?: SessionDialogueSelfReviewHook
  onAnswered?: (input: Readonly<{ questionId: string; text: string; ms: number; promptBytes: number; attempts?: number; gapReason?: string }>) => void
  onGap?: (input: Readonly<{ questionId: string; reason: string; detail?: string }>) => void
  onRetry?: (input: Readonly<{ questionId: string; attempt: number; errorCode: string }>) => void
  onUnchecked?: (input: Readonly<{ questionId: string; kind: 'number' | 'direction-chip'; number?: string; sentence?: string }>) => void
}>

export type SessionDialogueEngineOutcome =
  | Readonly<{
    kind: 'ok'
    narrative: AnalysisSessionNarrative
    sessionPlan?: Readonly<{ avoid: string; suggested: string }>
    answers: Readonly<Partial<Record<string, string>>>
    gaps: readonly Readonly<{ questionId: string; reason: string }>[]
    missingReadings: readonly string[]
    sectionEvidence: Readonly<Partial<Record<string, readonly string[]>>>
    profileId: string
    selfReview?: SessionDialogueSelfReviewRecord
    authorBotId?: string
    /** 换段后实际发往的新 part sessionId（trace 透出；没换段/失败时缺席）。 */
    authorSessionId?: string
  }>
  | Readonly<{
    kind: 'failed'
    questionId: string
    reason: string
    detailValue?: string
    authorBotId?: string
    authorSessionId?: string
  }>

const LEGACY_SECTION_KEYS = ['previous', 'judgement', 'expectation', 'plan'] as const

const sectionKeysOf = (profile: SessionDialogueEngineProfile): readonly string[] =>
  profile.narrative?.sections.map(section => section.key) ?? LEGACY_SECTION_KEYS

function narrativeOf(value: unknown, sectionKeys: readonly string[]): AnalysisSessionNarrative | undefined {
  if (value === null || typeof value !== 'object') return undefined
  const record = value as Record<string, unknown>
  const complete = (candidate: Record<string, unknown>): boolean =>
    sectionKeys.every(key => typeof candidate[key] === 'string')
  const candidate = complete(record)
    ? record
    : (record.narrative !== null && typeof record.narrative === 'object'
      ? record.narrative as Record<string, unknown>
      : undefined)
  if (candidate === undefined || !complete(candidate)) return undefined
  const direction = typeof candidate.direction === 'string' ? candidate.direction : undefined
  const confidence = candidate.confidence === '高' || candidate.confidence === '中' || candidate.confidence === '低'
    ? candidate.confidence
    : undefined
  return {
    ...Object.fromEntries(sectionKeys.map(key => [key, candidate[key] as string])),
    ...(direction === undefined ? {} : { direction }),
    ...(confidence === undefined ? {} : { confidence })
  }
}

/** 自审结果落成记录：改后/未通过都照发，只记 verdict 与条数。 */
function reviewRecordOf(outcome: AnalysisSelfReviewOutcome, sectionKeys: readonly string[]): SessionDialogueSelfReviewRecord {
  const issues = Array.isArray(outcome.issues) ? outcome.issues : []
  let correctedCount = 0
  for (const item of issues) {
    if (item === null || typeof item !== 'object') continue
    const issue = item as Record<string, unknown>
    const where = typeof issue.where === 'string' ? issue.where.trim() : ''
    if (!sectionKeys.includes(where)) continue
    if (typeof issue.corrected === 'string' && issue.corrected.trim() !== '') correctedCount += 1
  }
  return {
    verdict: outcome.verdict,
    issueCount: issues.length,
    correctedCount,
    ...(typeof outcome.notes === 'string' && outcome.notes !== '' ? { notes: outcome.notes } : {})
  }
}

async function selfReviewOf(
  input: SessionDialogueEngineInput,
  dialogue: Extract<SessionDialogueResult, { kind: 'ok' }>,
  sectionKeys: readonly string[]
): Promise<Readonly<{ narrative: AnalysisSessionNarrative; record: SessionDialogueSelfReviewRecord }> | undefined> {
  if (input.selfReview === undefined || input.invokeText === undefined) return undefined
  const output = { ...dialogue.narrative }
  const context: AnalysisSelfReviewContext & Readonly<{ invokeText?: AnalysisSelfReviewInvokeText }> = {
    run: { id: input.runId } as AnalysisRun,
    now: input.now(),
    timeZone: input.timeZone?.() ?? 'UTC',
    snapshot: { facts: input.facts, caveats: [] } as never,
    output,
    validated: output,
    getLanguage: async () => input.language,
    signal: input.signal,
    invokeText: input.invokeText
  }
  let outcome: AnalysisSelfReviewOutcome | undefined
  try {
    outcome = await input.selfReview(context)
  } catch {
    outcome = undefined
  }
  if (outcome === undefined) return undefined
  const reviewed = narrativeOf(outcome.output, sectionKeys)
  return {
    narrative: reviewed === undefined ? dialogue.narrative : { ...dialogue.narrative, ...reviewed },
    record: reviewRecordOf(outcome, sectionKeys)
  }
}

/** 一次事实的数值里能读出哪些数：数字照收，字符串里的数（「+12.6 点」这种）抽出来。 */
function numbersIn(value: unknown): number[] {
  if (typeof value === 'number') return [value]
  if (typeof value === 'string') return [...value.matchAll(/-?\d+(?:\.\d+)?/gu)].map(match => Number(match[0]))
  return []
}

/**
 * 跑一档多轮对话：切读数 → 逐问调模型 → 收尾自审。
 *
 * 平台只负责这一段通用流程；档位/题面、可读词、触发文案与自审钩子全部注入。
 */
export async function runSessionDialogueForProfile(input: SessionDialogueEngineInput): Promise<SessionDialogueEngineOutcome> {
  const { facts, profile } = input
  const referenceMap = buildAnalysisReferenceMap({
    facts: facts as never,
    evidenceRefs: input.evidenceRefs as never
  })
  const slices = profileSlicesOf({
    profile: { id: profile.id, questions: profile.questions },
    facts: facts as never,
    asOf: input.asOf
  }).map((slice) => {
    const present = new Set(slice.facts.map(fact => (fact as { metric?: string }).metric))
    const question = profile.questions.find(candidate => candidate.id === slice.id)
    const missing = (question?.metrics ?? []).filter(metric => !present.has(metric))
      .map(metric => input.metricName(metric))
      .filter((name): name is string => typeof name === 'string' && name.trim() !== '')
    return {
      ...slice,
      ...(missing.length === 0 ? {} : { missing }),
      lines: renderSessionSliceLines({
        facts: slice.facts as never,
        factHandleById: referenceMap.factHandleById,
        evidenceHandleById: referenceMap.evidenceHandleById,
        metricName: metric => input.metricName(metric) ?? null,
        ...(input.valueName === undefined ? {} : { valueName: input.valueName }),
        clock: iso => iso.slice(11, 16)
      })
    }
  })
  let authorBotId: string | undefined
  let authorSessionId: string | undefined
  const sectionKeys = sectionKeysOf(profile)
  const dialogue = await runSessionDialogue({
    questions: { id: profile.id, questions: profile.questions },
    // 观点卡问是可选追加问：即使档位误标 fatal，也绝不拿它判整条失败。
    fatalIds: profile.questions
      .filter(question => question.fatal === true && question.id !== 'postCard')
      .map(question => question.id),
    directionTerms: input.directionTerms,
    chipQuestionId: profile.chipQuestionId ?? null,
    planQuestionId: profile.planQuestionId ?? null,
    ...(profile.narrative === undefined ? {} : { narrativeSections: profile.narrative.sections }),
    ...(input.triggerBrief === undefined ? {} : { triggerBrief: input.triggerBrief }),
    ...(input.triggerBriefGap === undefined ? {} : { triggerBriefGap: input.triggerBriefGap }),
    ...(input.triggerBriefQuestionIds === undefined ? {} : { triggerBriefQuestionIds: input.triggerBriefQuestionIds }),
    ...(input.manualBrief === undefined ? {} : { manualBrief: input.manualBrief }),
    invoke: async ({ messages: asked, callIndex }) => {
      const io = input.io?.begin({
        analysisRunId: input.runId, callIndex, callKind: 'dialogue', prompt: [...asked],
        modelProviderId: input.model?.providerId ?? null, modelId: input.model?.modelId ?? null,
        timeoutMs: input.timeoutMs
      })
      const answer = input.invokeText === undefined
        ? { ok: false as const, errorCode: 'text-invoker-missing' }
        : await input.invokeText({ taskId: input.runId, messages: [...asked], timeoutMs: input.timeoutMs, abortSignal: input.signal })
      if (io) input.io?.complete({
        id: io.id, outputStatus: answer.ok ? 'answered' : 'transport-error',
        ...(answer.ok && answer.trace?.sessionId !== undefined ? { sessionId: answer.trace.sessionId } : {}),
        ...(answer.ok ? { output: answer.text } : { failureDetailCode: `dialogue:${answer.detailCode ?? answer.errorCode}` }),
        ...(answer.ok ? { retainBodies: false } : {})
      })
      if (answer.ok && authorBotId === undefined && typeof answer.modelId === 'string' && answer.modelId !== '') authorBotId = answer.modelId
      if (answer.ok && authorSessionId === undefined && typeof answer.trace?.sessionId === 'string' && answer.trace.sessionId !== '') {
        authorSessionId = answer.trace.sessionId
      }
      return answer
    },
    slices,
    language: input.language,
    snapshotNumbers: facts.flatMap(fact => numbersIn(fact.value)),
    now: () => Date.parse(input.now()),
    ...(input.onAnswered === undefined ? {} : { onAnswered: input.onAnswered }),
    ...(input.onGap === undefined ? {} : { onGap: input.onGap }),
    ...(input.onRetry === undefined ? {} : { onRetry: input.onRetry }),
    ...(input.onUnchecked === undefined ? {} : { onUnchecked: input.onUnchecked })
  })
  if (dialogue.kind !== 'ok') {
    return {
      kind: 'failed', questionId: dialogue.questionId, reason: dialogue.reason,
      ...(dialogue.detailValue === undefined ? {} : { detailValue: dialogue.detailValue }),
      ...(authorBotId === undefined ? {} : { authorBotId }),
      ...(authorSessionId === undefined ? {} : { authorSessionId })
    }
  }
  const review = await selfReviewOf(input, dialogue, sectionKeys)
  return {
    kind: 'ok',
    narrative: review?.narrative ?? dialogue.narrative,
    ...(dialogue.sessionPlan === undefined ? {} : { sessionPlan: dialogue.sessionPlan }),
    answers: dialogue.answers,
    gaps: dialogue.gaps,
    missingReadings: dialogue.missingReadings,
    sectionEvidence: Object.fromEntries(slices.map(slice => [
      slice.id,
      [...new Set(slice.facts.flatMap(fact => fact.evidenceRefId === null || fact.evidenceRefId === undefined ? [] : [fact.evidenceRefId]))]
    ])),
    profileId: profile.id,
    ...(review === undefined ? {} : { selfReview: review.record }),
    ...(authorBotId === undefined ? {} : { authorBotId }),
    ...(authorSessionId === undefined ? {} : { authorSessionId })
  }
}

/** 失败留痕那一栏的码：`dialogue-<哪一问>:<什么原因>[:<命中的值>]`。 */
export function dialogueFailureDetailCodeOf(
  failure: Readonly<{ questionId: string; reason: string; detailValue?: string }>
): string {
  const value = (failure.detailValue ?? '').replace(/\s+/gu, ' ').trim().slice(0, 40)
  return `dialogue-${failure.questionId}:${failure.reason}${value === '' ? '' : `:${value}`}`
}

/** 五问失败的原因码：按原因给码，不按形状给码。 */
export function dialogueFailureCodeOf(reason: string): AnalysisErrorCode {
  if (reason === 'timeout') return ANALYSIS_ERROR_CODES.timeout
  if (reason === 'empty-answer') return ANALYSIS_ERROR_CODES.emptyAnswer
  if (reason === 'number-not-traced') return ANALYSIS_ERROR_CODES.missingEvidence
  if (reason === 'model-not-ready' || reason === 'text-invoker-missing') return ANALYSIS_ERROR_CODES.providerNotReady
  return ANALYSIS_ERROR_CODES.providerError
}
