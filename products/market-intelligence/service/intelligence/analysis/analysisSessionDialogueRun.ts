import type { AnalysisDirectionTerm } from '@capabilities/briefing/browser'
import { ANALYSIS_DIRECTION_TERMS } from '@capabilities/briefing/browser'
import type { SessionSliceFamily } from '@platform/ai/analysis-run/prompt/sessionDialogueSlices'
import {
  runSessionDialogue,
  type SessionDialogueDeps as EngineSessionDialogueDeps,
  type SessionDialogueMessage as EngineSessionDialogueMessage,
  type SessionDialogueSlice as EngineSessionDialogueSlice
} from '@platform/ai/analysis-run/run/sessionDialogueRun'
import { sessionOpenQuestionSet } from '@capabilities/market-open'

import type { SessionOpenQuestionId, SessionOpenQuestionSet } from '@capabilities/shared-contracts'

/**
 * 盘口五问编排的适配器（旧导出全部保留）。
 *
 * 通用题间循环、消息拼装/解析、方向词注入与缺口语义在平台
 * `platform/ai/analysis-run/run/sessionDialogueRun.ts`；这里只补盘口默认档与方向词闭集，
 * 让旧调用方 import 不变。
 */

export type SessionDialogueSlice = EngineSessionDialogueSlice

export type SessionDialogueMessage = EngineSessionDialogueMessage

export type SessionDialogueResult =
  | Readonly<{
    kind: 'ok'
    narrative: { previous: string; judgement: string; expectation: string; plan: string; direction?: AnalysisDirectionTerm; confidence?: '高' | '中' | '低' }
    sessionPlan: { avoid: string; suggested: string }
    answers: Readonly<Partial<Record<SessionOpenQuestionId, string>>>
    gaps: readonly Readonly<{ questionId: SessionOpenQuestionId; reason: string }>[]
    missingReadings: readonly string[]
  }>
  | Readonly<{
    kind: 'failed'
    questionId: SessionOpenQuestionId
    reason: string
    detail?: string
    detailValue?: string
  }>

export type SessionDialogueDeps = Readonly<{
  invoke: (input: Readonly<{ callIndex: number; questionId: SessionOpenQuestionId; messages: readonly SessionDialogueMessage[] }>) => Promise<{ ok: true; text: string } | { ok: false; errorCode: string }>
  /** 用哪一套问题：缺省是盘口五问。 */
  questions?: SessionOpenQuestionSet
  fatalIds?: readonly SessionOpenQuestionId[]
  slices: readonly SessionDialogueSlice[]
  language: 'zh-CN' | 'en-US'
  /** 方向词闭集：缺省取共用渲染契约的五词。 */
  directionTerms?: readonly string[]
  chipQuestionId?: string
  planQuestionId?: string
  snapshotNumbers: readonly number[]
  now: () => number
  onRetry?: (input: Readonly<{ questionId: SessionOpenQuestionId; attempt: number; errorCode: string }>) => void
  onUnchecked?: (input: Readonly<{ questionId: SessionOpenQuestionId; kind: 'number' | 'direction-chip'; number?: string; sentence?: string }>) => void
  onGap?: (input: Readonly<{ questionId: SessionOpenQuestionId; reason: string; detail?: string }>) => void
  onAnswered?: (input: Readonly<{ questionId: SessionOpenQuestionId; text: string; ms: number; promptBytes: number; attempts?: number; gapReason?: string; toolCalls?: number }>) => void
  triggerBrief?: readonly string[]
  triggerBriefGap?: string
  triggerBriefQuestionIds?: readonly SessionOpenQuestionId[]
  manualBrief?: readonly string[]
}>

export async function runSessionOpenDialogue(deps: SessionDialogueDeps): Promise<SessionDialogueResult> {
  const engineDeps: EngineSessionDialogueDeps = {
    invoke: input => deps.invoke({ ...input, questionId: input.questionId as SessionOpenQuestionId }),
    slices: deps.slices,
    language: deps.language,
    snapshotNumbers: deps.snapshotNumbers,
    now: deps.now,
    questions: deps.questions ?? sessionOpenQuestionSet,
    directionTerms: deps.directionTerms ?? ANALYSIS_DIRECTION_TERMS,
    ...(deps.fatalIds === undefined ? {} : { fatalIds: deps.fatalIds }),
    ...(deps.chipQuestionId === undefined ? {} : { chipQuestionId: deps.chipQuestionId }),
    ...(deps.planQuestionId === undefined ? {} : { planQuestionId: deps.planQuestionId }),
    ...(deps.onRetry === undefined ? {} : { onRetry: input => deps.onRetry!({ ...input, questionId: input.questionId as SessionOpenQuestionId }) }),
    ...(deps.onUnchecked === undefined ? {} : { onUnchecked: input => deps.onUnchecked!({ ...input, questionId: input.questionId as SessionOpenQuestionId }) }),
    ...(deps.onGap === undefined ? {} : { onGap: input => deps.onGap!({ ...input, questionId: input.questionId as SessionOpenQuestionId }) }),
    ...(deps.onAnswered === undefined ? {} : { onAnswered: input => deps.onAnswered!({ ...input, questionId: input.questionId as SessionOpenQuestionId }) }),
    ...(deps.triggerBrief === undefined ? {} : { triggerBrief: deps.triggerBrief }),
    ...(deps.triggerBriefGap === undefined ? {} : { triggerBriefGap: deps.triggerBriefGap }),
    ...(deps.triggerBriefQuestionIds === undefined ? {} : { triggerBriefQuestionIds: deps.triggerBriefQuestionIds }),
    ...(deps.manualBrief === undefined ? {} : { manualBrief: deps.manualBrief })
  }
  const result = await runSessionDialogue(engineDeps)
  if (result.kind === 'failed') {
    return {
      kind: 'failed',
      questionId: result.questionId as SessionOpenQuestionId,
      reason: result.reason,
      ...(result.detail === undefined ? {} : { detail: result.detail }),
      ...(result.detailValue === undefined ? {} : { detailValue: result.detailValue })
    }
  }
  return {
    kind: 'ok',
    narrative: {
      previous: result.narrative.previous,
      judgement: result.narrative.judgement,
      expectation: result.narrative.expectation,
      plan: result.narrative.plan,
      ...(result.narrative.direction === undefined ? {} : { direction: result.narrative.direction as AnalysisDirectionTerm }),
      ...(result.narrative.confidence === undefined ? {} : { confidence: result.narrative.confidence })
    },
    sessionPlan: { avoid: result.sessionPlan.avoid, suggested: result.sessionPlan.suggested },
    answers: result.answers as Readonly<Partial<Record<SessionOpenQuestionId, string>>>,
    gaps: result.gaps.map(gap => ({ questionId: gap.questionId as SessionOpenQuestionId, reason: gap.reason })),
    missingReadings: result.missingReadings
  }
}

export type { SessionSliceFamily }
