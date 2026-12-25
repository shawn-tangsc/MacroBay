import type { StructuredModelMessage } from '@platform/ai/invocation/structuredModelInvocationTypes'

import { ANALYSIS_DIRECTION_TERMS, readableAnalysisName, type AnalysisDirectionTerm } from '@capabilities/briefing/browser'
import type { SignalEvidence } from '@capabilities/intelligence'
import { analysisInvocationPolicy as marketAnalysisInvocationPolicy } from '@platform/ai/analysis-run/run/invocationPolicy'
import {
  dialogueFailureCodeOf,
  dialogueFailureDetailCodeOf,
  runSessionDialogueForProfile,
  type SessionDialogueSelfReviewHook
} from '@platform/ai/analysis-run/run/sessionDialogueEngine'
import { triggerBriefLines, triggerBriefOf } from '@platform/ai/analysis-run/prompt/triggerBrief'
import { capabilityAnalysisHookContributions } from '@capabilities/generated/capabilityAnalysisHooks'
import type { AnalysisCapabilityHookContribution } from '@platform/ai/analysis-run/contracts/hooks'
import { capitalQuietProfile, decideCapitalQuietDay } from '@capabilities/funds-ledger/browser'
import { manualRatesBriefHeader, manualRatesBriefLines } from '@capabilities/macro-research'
import { marketStateRuleNames } from '@capabilities/market-watch/browser'
import type { SelfReviewRecord } from '@capabilities/sentiment'

import { sessionProfileOf, type SessionProfile, type SessionProfileId } from './analysisRoleBindings'
import { readableFactValueName } from '@capabilities/shared-contracts'
import type { MarketAnalysisReadableNames } from '@capabilities/shared-contracts'

export { dialogueFailureCodeOf, dialogueFailureDetailCodeOf }

/**
 * 盘口档「五问一答」的适配器（旧导出全部保留）。
 *
 * 通用对话引擎（逐问、切片、拼消息、调模型、落 io、自审回合）已移入平台
 * `platform/ai/analysis-run/run/sessionDialogueEngine.ts`；这里只做领域装配：
 * 档位（含资金面平静日短版）、能力可读词/触发文案、能力 `selfReview` 钩子与日志标记。
 */

export type SessionDialogueOutcome =
  | Readonly<{
    kind: 'ok'
    /** 按档位声明的段键动态落键（旧四段或单段 report）；可带方向/置信度。 */
    narrative: Readonly<Record<string, string> & { direction?: AnalysisDirectionTerm; confidence?: '高' | '中' | '低' }>
    sessionPlan?: Readonly<{ avoid: string; suggested: string }>
    /** 每一问原文（发布解读那档按问题 id 取用）。 */
    answers: Readonly<Partial<Record<string, string>>>
    /** 这一跑缺了哪几问、为什么：结构化缺口要跟着正文一起出去。 */
    gaps: readonly Readonly<{ questionId: string; reason: string }>[]
    /** 「哪几问要、但这次没给到」的读数名（读者可读名）。 */
    missingReadings?: readonly string[]
    /** 写这一跑的是哪只 bot：运行行据此署名。 */
    authorBotId?: string
    /** 换段后实际发往的新 part sessionId：运行行/io 据此记下实际写的那一段。 */
    authorSessionId?: string
    /** 这一跑实际用了哪一档（执行层会按平静判据换档）。 */
    profileId: SessionProfileId
    /** 每一问引用到的切片证据。 */
    sectionEvidence?: Readonly<Partial<Record<string, readonly string[]>>>
    /** 自审那一回合的结果（只有带 selfReview 钩子的档跑）；它是事后事实，unresolved 也照发。 */
    selfReview?: SelfReviewRecord
  }>
  | Readonly<{
    kind: 'failed'
    questionId: string
    reason: string
    detailValue?: string
    authorBotId?: string
    authorSessionId?: string
  }>

export type SessionDialogueExecutionInput = Readonly<{
  runId: string
  asOf: string
  facts: readonly Readonly<{
    metric: string; value: unknown; unit: string | null; observedAt: string | null; asOf?: string
    subject?: string; sourceLabel?: string; factId?: string; evidenceRefId?: string | null
  }>[]
  evidenceRefs: readonly unknown[]
  language: 'zh-CN' | 'en-US'
  /** 合并后的分析词表（产品装配显式传入，能力包不静态持有整表）。 */
  vocabulary: MarketAnalysisReadableNames
  /** 走哪一档配置：盘口（默认）/ 发布解读 / 市场状态。 */
  profile?: SessionProfile
  /** 这次运行自己的账本证据（阈值与触发值只有这一个出处）；只有 ust-rates 那档需要。 */
  triggerEvidence?: SignalEvidence | null
  /** 这一档是否必须有触发证据：有就必须有，没有就写具名缺口，不让模型猜。 */
  triggerBriefRequired?: boolean
  /** 手动宏观解读：把当前读数与门槛摆给模型看，并标明「未越线、不是触发证据」。 */
  manualRatesBrief?: boolean
  /** 这次运行是怎么被叫醒的：signal / manual / schedule。 */
  triggerKind?: 'signal' | 'manual' | 'schedule'
  /** 盘口那一场（asia/europe/us）：第一段要说是哪一档开盘。 */
  triggerSlotName?: string
  /** 读者时区（IANA）：触发段的观测时刻按它写；不传按 UTC。 */
  timeZone?: () => string
  /** 纯文本调用面：invoke 会按 JSON 解析，而前几问是散文。 */
  invokeText?: (request: Readonly<{ taskId: string; messages: readonly StructuredModelMessage[]; timeoutMs?: number; abortSignal?: AbortSignal }>) => Promise<
    | Readonly<{ ok: true; text: string; modelId?: string }>
    | Readonly<{ ok: false; errorCode: string; detailCode?: string }>
  >
  io?: Readonly<{
    begin: (input: Readonly<{ analysisRunId: string; callIndex: number; callKind: 'dialogue'; prompt: readonly StructuredModelMessage[]; modelProviderId: string | null; modelId: string | null; timeoutMs: number }>) => { id: string }
    complete: (input: Readonly<{ id: string; outputStatus: 'answered' | 'transport-error'; output?: string; failureDetailCode?: string; retainBodies?: boolean }>) => void
  }>
  model?: Readonly<{ providerId: string | null; modelId: string | null }> | undefined
  signal: AbortSignal | undefined
  now: () => string
  log?: (line: string) => void
}>

/**
 * 这一档的自审钩子：按 profile id 找声明了该档的能力贡献，读它的 `selfReview` 槽位。
 * 没有声明该槽位的能力（或槽位返回 undefined）就不跑自审，保持原行为。
 */
function selfReviewHookOf(profileId: string): SessionDialogueSelfReviewHook | undefined {
  const contributions: readonly AnalysisCapabilityHookContribution[] = capabilityAnalysisHookContributions
  for (const contribution of contributions) {
    const slots = contribution.slots
    if (slots.selfReview === undefined) continue
    const declared = slots.dialogue?.profiles.includes(profileId) === true
      || (slots.profiles ?? []).some(profile => profile.id === profileId)
    if (declared) return slots.selfReview
  }
  return undefined
}

/**
 * 把这次运行的截止时刻按读者时区写成 `YYYY-MM-DD HH:mm GMT+8`（用户 2026-12-25：
 * 06:24 的分析不能把「数据截至」写成前一天 22:23 UTC）。
 */
function readerCutoffLabelOf(asOf: string, timeZone: string, language: 'zh-CN' | 'en-US'): string | undefined {
  const date = new Date(asOf)
  if (Number.isNaN(date.getTime())) return undefined
  try {
    const parts = new Intl.DateTimeFormat(language === 'zh-CN' ? 'zh-CN' : 'en-US', {
      year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
      hourCycle: 'h23', timeZone, timeZoneName: 'shortOffset'
    }).formatToParts(date)
    const part = (type: Intl.DateTimeFormatPartTypes): string => parts.find(candidate => candidate.type === type)?.value ?? ''
    const label = `${part('year')}-${part('month')}-${part('day')} ${part('hour')}:${part('minute')} ${part('timeZoneName')}`.trim()
    return label.length > 0 ? label : undefined
  } catch {
    return undefined
  }
}

export async function runSessionOpenDialogueForRun(input: SessionDialogueExecutionInput): Promise<SessionDialogueOutcome> {
  const { facts } = input
  const baseProfile = sessionProfileOf(input.profile?.id)
  // 资金面平静日短版：每天一次分析雷打不动，平静只决定写多短（判据在能力公开入口）。
  const profile = baseProfile.id === 'capital' && decideCapitalQuietDay(facts).state === 'quiet'
    ? capitalQuietProfile
    : baseProfile
  const calendarEvent = profile.id === 'calendar-event'
  const triggerEntries = triggerBriefOf({ evidence: input.triggerEvidence ?? null, language: input.language })
  const triggerBrief = triggerEntries === undefined
    ? undefined
    : triggerBriefLines({
      entries: triggerEntries,
      language: input.language,
      // 名字表由产出这些 id 的能力提供，这里只查表、不命名。
      ruleName: (ruleId) => {
        const name = marketStateRuleNames[ruleId]
        return name === undefined ? undefined : (input.language === 'zh-CN' ? name.zh : name.en)
      },
      clock: (iso) => {
        const parsed = new Date(iso)
        if (Number.isNaN(parsed.getTime())) return iso.slice(11, 16)
        return new Intl.DateTimeFormat(input.language === 'zh-CN' ? 'zh-CN' : 'en-US', {
          hour: '2-digit', minute: '2-digit', hour12: false, timeZone: input.timeZone?.() ?? 'UTC'
        }).format(parsed)
      }
    })
  const marketState = profile.id === 'market-state'
  const wantsTriggerBrief = (calendarEvent || marketState || profile.triggerBrief === true) && (input.triggerBriefRequired === true || triggerBrief !== undefined)
  // 该有触发读数却没读到 → 具名缺口（手动/盘口都不在正文里交代来源）。
  const triggerBriefGap = !wantsTriggerBrief || triggerEntries !== undefined
    ? undefined
    : input.triggerKind === 'manual' || input.triggerKind === 'schedule'
      ? undefined
      : (input.language === 'zh-CN'
        ? '这次没拿到触发证据（账本里没有这次运行的读数记录），阈值与触发值按缺口写，不猜、不倒推。'
        : 'No trigger evidence was available for this run; report the threshold and trigger value as missing.')
  const manualLines = input.manualRatesBrief === true ? manualRatesBriefLines({ facts, language: input.language }) : undefined
  const manualBrief = manualLines === undefined ? undefined : [manualRatesBriefHeader(input.language), ...manualLines]
  // 触发读数注入哪几问：能力档位自己的白名单优先；发布解读那档沿用两问默认。
  const triggerBriefQuestionIds = profile.triggerBriefQuestionIds !== undefined
    ? profile.triggerBriefQuestionIds
    : calendarEvent ? ['variables', 'pricing'] as const : undefined
  const selfReview = selfReviewHookOf(profile.id)
  const cutoffLabel = profile.readerTimeCutoff === true
    ? readerCutoffLabelOf(input.asOf, input.timeZone?.() ?? 'UTC', input.language)
    : undefined
  const cutProfile: SessionProfile = cutoffLabel === undefined
    ? profile
    : {
        ...profile,
        questions: profile.questions.map(question => question.id !== (profile.planQuestionId ?? 'plan')
          ? question
          : {
              ...question,
              zh: `${question.zh}\n\n本次数据截止时刻（读者时区）：${cutoffLabel}。最后一行写「数据截至：${cutoffLabel}」，照抄这个时刻与时区，不要换算成 UTC。`,
              en: `${question.en}\n\nThis run's data cutoff in the reader's time zone: ${cutoffLabel}. End with "Data as of: ${cutoffLabel}" verbatim; do not convert it to UTC.`
            })
      }
  const outcome = await runSessionDialogueForProfile({
    runId: input.runId,
    asOf: input.asOf,
    profile: cutProfile,
    facts,
    evidenceRefs: input.evidenceRefs,
    language: input.language,
    ...(input.invokeText === undefined ? {} : { invokeText: input.invokeText }),
    ...(input.io === undefined ? {} : { io: input.io }),
    ...(input.model === undefined ? {} : { model: input.model }),
    signal: input.signal,
    now: input.now,
    ...(input.timeZone === undefined ? {} : { timeZone: input.timeZone }),
    timeoutMs: marketAnalysisInvocationPolicy.modelTimeoutMs,
    ...(triggerBrief === undefined ? {} : { triggerBrief }),
    ...(triggerBriefGap === undefined ? {} : { triggerBriefGap }),
    ...(triggerBriefQuestionIds === undefined ? {} : { triggerBriefQuestionIds }),
    ...(manualBrief === undefined ? {} : { manualBrief }),
    metricName: (metric) => readableAnalysisName(input.vocabulary, 'metric', metric),
    valueName: (metric, value) => readableFactValueName(input.vocabulary, metric, value),
    directionTerms: ANALYSIS_DIRECTION_TERMS,
    ...(selfReview === undefined ? {} : { selfReview }),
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
    })),
    onUnchecked: ({ questionId, kind, number, sentence }) => (input.log ?? console.log)(JSON.stringify({
      marker: 'MI_ANALYSIS_DIALOGUE_UNCHECKED', analysisRunId: input.runId, questionId, kind,
      ...(number === undefined ? {} : { number }), ...(sentence === undefined ? {} : { sentence })
    }))
  })
  if (outcome.kind !== 'ok') {
    return {
      kind: 'failed', questionId: outcome.questionId, reason: outcome.reason,
      ...(outcome.detailValue === undefined ? {} : { detailValue: outcome.detailValue }),
      ...(outcome.authorBotId === undefined ? {} : { authorBotId: outcome.authorBotId }),
      ...(outcome.authorSessionId === undefined ? {} : { authorSessionId: outcome.authorSessionId })
    }
  }
  return {
    kind: 'ok',
    narrative: {
      ...Object.fromEntries(
        Object.entries(outcome.narrative).filter(([key]) => key !== 'direction' && key !== 'confidence')
      ) as Record<string, string>,
      ...(outcome.narrative.direction === undefined ? {} : { direction: outcome.narrative.direction as AnalysisDirectionTerm }),
      ...(outcome.narrative.confidence === undefined ? {} : { confidence: outcome.narrative.confidence })
    },
    ...(outcome.sessionPlan === undefined ? {} : { sessionPlan: outcome.sessionPlan }),
    answers: outcome.answers,
    gaps: outcome.gaps,
    missingReadings: outcome.missingReadings,
    sectionEvidence: outcome.sectionEvidence,
    profileId: outcome.profileId as SessionProfileId,
    ...(outcome.selfReview === undefined ? {} : { selfReview: outcome.selfReview }),
    ...(outcome.authorBotId === undefined ? {} : { authorBotId: outcome.authorBotId }),
    ...(outcome.authorSessionId === undefined ? {} : { authorSessionId: outcome.authorSessionId })
  }
}
