import type { AnalysisHookRegistry } from '../contracts/hooks'
import type { AnalysisSessionProfile } from '../contracts/sessionDialogue'
import {
  runSessionDialogueForProfile,
  type SessionDialogueEngineFact,
  type SessionDialogueEngineInput,
  type SessionDialogueEngineOutcome,
  type SessionDialogueInvokeText
} from './sessionDialogueEngine'
import {
  sessionProfileIdForRun,
  sessionProfileMappingsFromContributions,
  sessionProfilesFromContributions
} from './sessionProfiles'

export type SessionDialogueDriverPorts = Readonly<{
  now: () => string
  timeZone?: () => string
  timeoutMs: number
  metricName: (metric: string) => string | null | undefined
  valueName?: (metric: string, value: unknown) => string | undefined
  directionTerms: readonly string[]
  log?: (line: string) => void
}>

export type SessionDialogueDriverRunInput = Readonly<{
  runId: string
  asOf: string
  triggerKey?: string
  zodiacKey?: string
  /** 触发所属模块：带 moduleId 的手动/运行选档（如 manual.refresh + ust-rates 落宏观解读档）。 */
  moduleId?: string | null
  profileId?: string
  facts: readonly SessionDialogueEngineFact[]
  evidenceRefs: readonly unknown[]
  language: 'zh-CN' | 'en-US'
  invokeText?: SessionDialogueInvokeText
  io?: SessionDialogueEngineInput['io']
  model?: SessionDialogueEngineInput['model']
  signal?: AbortSignal
  triggerBrief?: readonly string[]
  triggerBriefGap?: string
  triggerBriefQuestionIds?: readonly string[]
  manualBrief?: readonly string[]
  selfReview?: SessionDialogueEngineInput['selfReview']
}>

export type HooksSessionDialogueDriver = Readonly<{
  profileFor(input: Readonly<{ triggerKey?: string; zodiacKey?: string; moduleId?: string | null }>): AnalysisSessionProfile | undefined
  run(input: SessionDialogueDriverRunInput): Promise<SessionDialogueEngineOutcome>
}>

/**
 * 多轮对话的平台驱动（设计 §4.1.20.6 ②）：从已注册能力钩子的 `dialogue` 声明收集 profile 对象
 * 与选档映射，按触发键前缀/生肖键选档后调平台 `runSessionDialogueForProfile`。
 */
export function createHooksSessionDialogueDriver(
  registry: AnalysisHookRegistry,
  ports: SessionDialogueDriverPorts
): HooksSessionDialogueDriver {
  const contributions = registry.definitions().map(hooks => ({ slots: hooks }))
  const profiles = sessionProfilesFromContributions(contributions)
  const mappings = sessionProfileMappingsFromContributions(contributions)

  const profileFor = (input: Readonly<{ triggerKey?: string; zodiacKey?: string; moduleId?: string | null }>): AnalysisSessionProfile | undefined => {
    const id = sessionProfileIdForRun(mappings, input)
    return id === undefined ? undefined : profiles[id]
  }

  return {
    profileFor,
    async run(input) {
      const profileId = input.profileId
        ?? sessionProfileIdForRun(mappings, {
          ...(input.triggerKey === undefined ? {} : { triggerKey: input.triggerKey }),
          ...(input.zodiacKey === undefined ? {} : { zodiacKey: input.zodiacKey }),
          ...(input.moduleId === undefined ? {} : { moduleId: input.moduleId })
        })
      const profile = profileId === undefined ? undefined : profiles[profileId]
      if (profile === undefined) {
        throw new Error(`analysis-session-profile-missing:${profileId ?? input.triggerKey ?? 'unknown'}`)
      }
      return runSessionDialogueForProfile({
        runId: input.runId,
        asOf: input.asOf,
        profile,
        facts: input.facts,
        evidenceRefs: input.evidenceRefs,
        language: input.language,
        ...(input.invokeText === undefined ? {} : { invokeText: input.invokeText }),
        ...(input.io === undefined ? {} : { io: input.io }),
        ...(input.model === undefined ? {} : { model: input.model }),
        signal: input.signal,
        now: ports.now,
        ...(ports.timeZone === undefined ? {} : { timeZone: ports.timeZone }),
        timeoutMs: ports.timeoutMs,
        ...(input.triggerBrief === undefined ? {} : { triggerBrief: input.triggerBrief }),
        ...(input.triggerBriefGap === undefined ? {} : { triggerBriefGap: input.triggerBriefGap }),
        ...(input.triggerBriefQuestionIds === undefined ? {} : { triggerBriefQuestionIds: input.triggerBriefQuestionIds }),
        ...(input.manualBrief === undefined ? {} : { manualBrief: input.manualBrief }),
        metricName: ports.metricName,
        ...(ports.valueName === undefined ? {} : { valueName: ports.valueName }),
        directionTerms: ports.directionTerms,
        ...(input.selfReview === undefined ? {} : { selfReview: input.selfReview }),
        onAnswered: ({ questionId, ms, promptBytes, attempts, gapReason }) => (ports.log ?? console.log)(JSON.stringify({
          marker: 'MI_ANALYSIS_DIALOGUE', analysisRunId: input.runId, questionId, ms, promptBytes, attempts,
          ...(gapReason === undefined ? {} : { gapReason })
        })),
        onGap: ({ questionId, reason, detail }) => (ports.log ?? console.log)(JSON.stringify({
          marker: 'MI_ANALYSIS_DIALOGUE_GAP', analysisRunId: input.runId, questionId, reason,
          ...(detail === undefined ? {} : { detail })
        })),
        onRetry: ({ questionId, attempt, errorCode }) => (ports.log ?? console.log)(JSON.stringify({
          marker: 'MI_ANALYSIS_DIALOGUE_RETRY', analysisRunId: input.runId, questionId, attempt, errorCode
        })),
        onUnchecked: ({ questionId, kind, number, sentence }) => (ports.log ?? console.log)(JSON.stringify({
          marker: 'MI_ANALYSIS_DIALOGUE_UNCHECKED', analysisRunId: input.runId, questionId, kind,
          ...(number === undefined ? {} : { number }), ...(sentence === undefined ? {} : { sentence })
        }))
      })
    }
  }
}
