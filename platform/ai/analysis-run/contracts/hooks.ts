import type { AnalysisRun } from './analysisRun'
import type { EvidenceSnapshot } from './analysisEvidence'
import type { AnalysisOutputRedaction, AnalysisProseLanguage } from './analysisOutput'

export type AnalysisTriggerInput = Readonly<{
  triggerKey: string
  moduleId?: string | null
  triggerEventKey?: string | null
  analysisKind?: string
}>

export type AnalysisTriggerMatch = Readonly<{
  capabilityId: string
  analysisKind: string
  analysisId: string
  profileId?: string
  moduleId?: string | null
  triggerEventKey?: string | null
}>

export type AnalysisRunContext = Readonly<{
  run: AnalysisRun
  now: string
  timeZone: string
  getLanguage?: () => Promise<AnalysisProseLanguage>
  signal?: AbortSignal
}>

export type AnalysisPromptSection = Readonly<{ id: string; text: string }>

/** 能力给平台的提示词材料；共用护栏、事实/引用渲染、消息外壳由平台骨架拼。 */
export type AnalysisPromptSpec = Readonly<{
  profileId?: string
  promptVersion: string
  skillVersion?: string
  outputSchemaVersion: 1 | 2 | 3
  systemRules?: readonly string[]
  sections: readonly AnalysisPromptSection[]
  outputContract?: string
}>

export type AnalysisValidateContext<TOutput = unknown> = AnalysisRunContext & Readonly<{
  snapshot: EvidenceSnapshot
  output: unknown
}>

export type AnalysisValidationVerdict<TOutput = unknown> =
  | Readonly<{
    ok: true
    output: TOutput
    redactions?: readonly AnalysisOutputRedaction[]
    notApplicable?: readonly unknown[]
  }>
  | Readonly<{ ok: false; errorCode: string; detailCode: string; rule?: string; detail?: string }>

/** 能力算好的结论/推送内容；平台只负责按 `kind` 投递。 */
export type AnalysisNotificationRequest = Readonly<{
  kind: string
  payload: unknown
}>

export type AnalysisConclusionHook = Readonly<{
  notification?: AnalysisNotificationRequest
}>

export type AnalysisConclusionContext<TOutput = unknown> = AnalysisRunContext & Readonly<{
  snapshot: EvidenceSnapshot
  output: TOutput
}>

/** 工作记录内容；真正写库走平台 agent-hall 的公共 API。 */
export type AnalysisWorkRecordHook = Readonly<{
  actorKey: string
  workKey: string
  titleKey: string
  titleParams?: Readonly<Record<string, string | number | boolean | null>>
  moduleId?: string | null
  detailRef?: Readonly<Record<string, unknown>>
  payload?: Readonly<Record<string, unknown>>
}>

export type AnalysisWorkRecordContext<TOutput = unknown> = AnalysisRunContext & Readonly<{
  snapshot: EvidenceSnapshot
  output: TOutput
}>

/**
 * 一个能力分析向平台注册的全部领域钩子。
 *
 * 平台运行器只调用这些方法，不 import 能力/产品、不内置能力清单；领域规则与文案都留在钩子实现里。
 */
export type AnalysisCapabilityHooks<TOutput = unknown> = Readonly<{
  capabilityId: string
  analysisKind: string
  analysisId: string
  /** ① 触发门闸：不认领返回 undefined。 */
  matchTrigger(input: AnalysisTriggerInput): AnalysisTriggerMatch | undefined
  /** ② profile / 题面 / 切片 / skill 材料。 */
  buildPrompt(input: AnalysisRunContext): Promise<AnalysisPromptSpec>
  /** ③ 调本能力公开读口组装证据；冻结/哈希/落库归平台。 */
  buildSnapshot(input: AnalysisRunContext): Promise<EvidenceSnapshot>
  /** ④ 输出领域校验 + 证据引用规则。 */
  validateOutput(input: AnalysisValidateContext): AnalysisValidationVerdict<TOutput> | Promise<AnalysisValidationVerdict<TOutput>>
  /** ⑤ 结论与推送文案（只产内容，不发送）。 */
  buildConclusion?(input: AnalysisConclusionContext<TOutput>): AnalysisConclusionHook | undefined
  /** ⑥ work record 内容（写由平台 agent-hall 做）。 */
  buildWorkRecord?(input: AnalysisWorkRecordContext<TOutput>): AnalysisWorkRecordHook | undefined
}>

export type AnalysisHookMatch = Readonly<{
  hooks: AnalysisCapabilityHooks
  match: AnalysisTriggerMatch
}>

export interface AnalysisHookRegistry {
  register(hooks: AnalysisCapabilityHooks): void
  definitions(): readonly AnalysisCapabilityHooks[]
  matches(input: AnalysisTriggerInput): readonly AnalysisHookMatch[]
  resolve(input: AnalysisTriggerInput): AnalysisHookMatch | undefined
}

/** 平台提供的运行端口形状；具体实现由装配注入。 */
export type AnalysisRunPorts = Readonly<{
  now: () => string
  timeZone: () => string
  getLanguage?: () => Promise<AnalysisProseLanguage>
  signal?: AbortSignal
}>

/** 「立即分析」档位的注册形状；具体档位由能力声明，平台不内置清单。 */
export type AnalysisRunTargetRegistration = Readonly<{
  key: string
  capabilityId: string
  analysisId: string
  profileId?: string
  moduleId?: string | null
}>
