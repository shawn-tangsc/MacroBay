import type { AnalysisRun } from './analysisRun'
import type { EvidenceSnapshot } from './analysisEvidence'
import type { AnalysisOutputRedaction, AnalysisProseLanguage } from './analysisOutput'
import type { AnalysisContentNote } from '../run/contentNotes'
import type { StructuredModelMessage } from '@platform/ai/invocation/structuredModelInvocationTypes'
import type {
  AnalysisDialogueProfileDeclaration,
  AnalysisSessionProfile
} from './sessionDialogue'

export type AnalysisTriggerInput = Readonly<{
  triggerKey: string
  moduleId?: string | null
  triggerEventKey?: string | null
  analysisKind?: string
  /** 平台按能力声明的 triggerKeys / triggerOrigin 解析出的触发来源；能力只读不写。 */
  triggerOrigin?: AnalysisTriggerOrigin | null
}>

/** 能力对一类触发键前缀的声明：平台只按最长前缀匹配，不认识任何具体前缀。 */
export type AnalysisTriggerKeyDeclaration = Readonly<{
  prefix: string
  category: string
  moduleId?: string | null
}>

export type AnalysisTriggerOrigin = Readonly<{
  category: string
  matchedPrefix?: string
  moduleId?: string | null
  declaredBy?: Readonly<{ capabilityId: string; analysisId: string }>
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

/** 可读名表：类别（metric/domain/caveat…）→ 词条键 → 语言 → 读者名。平台只渲染，不认识任何词条。 */
export type AnalysisReadableName = Readonly<Record<string, string>>
export type AnalysisReadableNames = Readonly<Record<string, Readonly<Record<string, AnalysisReadableName>>>>
export type AnalysisVocabulary = AnalysisReadableNames

/** 能力给平台的提示词材料；共用护栏、事实/引用渲染、消息外壳由平台骨架拼。 */
export type AnalysisPromptSpec = Readonly<{
  profileId?: string
  promptVersion: string
  skillVersion?: string
  outputSchemaVersion: 1 | 2 | 3
  systemRules?: readonly string[]
  sections: readonly AnalysisPromptSection[]
  outputContract?: string
  /** 本能力的可读名表（领域词 → 读者名），平台只用于渲染，不内置任何词条。 */
  readableNames?: AnalysisReadableNames
  /** 本能力的提示词词表（形状同可读名表；扩展字段由能力定义）。 */
  vocabulary?: AnalysisVocabulary
}>

/** 本能力可用的上下文限制与读数指标（code + 可用事实集），平台只消费声明。 */
export type AnalysisContextCaveat = Readonly<{
  code: string
  availableFactIds?: readonly string[]
}>

export type AnalysisContextMetric = Readonly<{
  code: string
  factIds: readonly string[]
}>

/** 领域内容校验的一条结果（不判成败，只报规则与细节）。 */
export type AnalysisContentCheckResult = Readonly<{
  rule: string
  detail?: string
  notApplicable?: readonly unknown[]
}>

export type AnalysisSelfReviewVerdict = 'pass' | 'fixed' | 'unresolved'

export type AnalysisSelfReviewOutcome<TOutput = unknown> = Readonly<{
  verdict: AnalysisSelfReviewVerdict
  issues?: readonly unknown[]
  notes?: string
  output?: TOutput
}>

export type AnalysisSelfReviewInvokeText = (
  request: Readonly<{
    taskId: string
    messages: readonly StructuredModelMessage[]
    timeoutMs?: number
    abortSignal?: AbortSignal
  }>
) => Promise<{ ok: true; text: string } | { ok: false; errorCode: string }>

export type AnalysisSelfReviewContext<TOutput = unknown> = AnalysisValidateContext<TOutput> & Readonly<{
  validated?: TOutput
  /** 自审回合的纯文本调用面；平台装配在可用时注入，缺省时能力槽位返回 undefined（不阻断发布）。 */
  invokeText?: AnalysisSelfReviewInvokeText
}>

/** 模块闸 / 显著性门闸的决定：不跑或跳过都要写清原因码。 */
export type AnalysisRunDecision =
  | Readonly<{ kind: 'proceed' }>
  | Readonly<{ kind: 'skip'; reasonCode: string; detail?: string }>
  | Readonly<{ kind: 'not-applicable'; reasonCode: string }>

export type AnalysisDecisionContext = AnalysisRunContext & Readonly<{
  match: AnalysisTriggerMatch
}>

/** 能力分析的档位声明；平台只按 id/触发键解析，不内置档位清单。 */
export type AnalysisProfileDeclaration = Readonly<{
  id: string
  triggerKeys?: readonly string[]
  moduleIds?: readonly string[]
  promptVersion?: string
  skillVersion?: string
  outputSchemaVersion?: 1 | 2 | 3
  [key: string]: unknown
}>

/** 多轮对话引擎由能力给出的钩子：平台只保留引擎与状态机，问题与切片归能力。 */
export type AnalysisDialogueHooks = Readonly<{
  /**
   * 本能力提供的对话档位：新声明传完整 profile 对象，过渡期仍接受旧 profile id 字符串。
   * 平台 `run/sessionProfiles` 只从对象项建档位表，字符串项在能力改造完成前不参与。
   */
  profiles: readonly AnalysisDialogueProfileDeclaration[]
  /** 触发键前缀 → 档位 id（周档等一个生肖下有多档时用）。 */
  /** 触发键前缀 → 档位；给了 `moduleId` 就只对带该 moduleId 的运行生效。 */
  triggerKeyProfilePrefixes?: readonly Readonly<{ prefix: string; moduleId?: string | null; profileId: string }>[]
  /** 生肖角色键 → 档位 id。 */
  zodiacProfile?: readonly Readonly<{ zodiacKey: string; profileId: string }>[]
  /** 同一档位按事实换档（如资金面平静日短版）。 */
  selectProfile?: (input: Readonly<{ baseProfileId: string; facts: readonly unknown[] }>) => AnalysisSessionProfile | undefined
  /** 账本触发读数的文字行；平台只渲染，不认识领域规则名。 */
  triggerBrief?: (input: Readonly<{
    profileId: string
    triggerKind?: string
    triggerSlotName?: string
    facts: readonly unknown[]
  }>) => readonly string[]
  /** 档位专属记录段（dragonWork / sessionPlan / judged 等）。 */
  record?: (input: Readonly<{
    profileId: string
    answers: Readonly<Partial<Record<string, string>>>
    selfReview?: unknown
    facts: readonly unknown[]
    run: AnalysisRun
  }>) => Readonly<Record<string, unknown>>
  start?(input: AnalysisRunContext & Readonly<{ profileId: string }>): unknown | Promise<unknown>
  answer?(input: AnalysisRunContext & Readonly<{ profileId: string; questionId: string; answer: unknown }>): unknown | Promise<unknown>
}>

/** 该分析档的署名角色与可用工具声明（不搬角色表；平台注册表按声明解析）。 */
export type AnalysisAgentRole = Readonly<{
  agentId: string
  roleKey?: string
  skillIds?: readonly string[]
  allowedTools?: readonly string[]
}>

export type AnalysisValidateContext<TOutput = unknown> = AnalysisRunContext & Readonly<{
  snapshot: EvidenceSnapshot
  output: unknown
  /**
   * 内容规则问过一轮后仍不合时的第二次校验：为 true 时内容规则改记 `contentNotes`、照常返回 ok，
   * 由平台/装配把注记并入读者可见的缺口；缺省与第一次一样按内容规则拒收。
   */
  settleContent?: boolean
}>

export type AnalysisValidationVerdict<TOutput = unknown> =
  | Readonly<{
    ok: true
    output: TOutput
    redactions?: readonly AnalysisOutputRedaction[]
    notApplicable?: readonly unknown[]
    /** 第二次校验（`settleContent: true`）下内容规则产生的注记；第一次校验不应返回。 */
    contentNotes?: readonly AnalysisContentNote[]
  }>
  | Readonly<{ ok: false; errorCode: string; detailCode: string; rule?: string; detail?: string }>

/** 能力算好的结论/推送内容；平台只负责按 `kind` 投递。 */
export type AnalysisNotificationRequest = Readonly<{
  kind: string
  payload: unknown
}>

export type AnalysisConclusionHook = Readonly<{
  notification?: AnalysisNotificationRequest
  /** 触发来源类别（与 triggerKeys/triggerOrigin 同一类别词），推送文案按它归类。 */
  triggerOriginCategory?: string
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
export type AnalysisCapabilityHookSlots<TOutput = unknown> = Readonly<{
  /** ⑦ 触发键前缀表：平台按最长前缀解析 triggerOrigin。 */
  triggerKeys?: readonly AnalysisTriggerKeyDeclaration[]
  /** 自定义触发来源分类（优先于 triggerKeys 声明）。 */
  triggerOrigin?(input: AnalysisTriggerInput): AnalysisTriggerOrigin | undefined
  /** 本能力的可读名词表。 */
  readableNames?(input: AnalysisRunContext): AnalysisReadableNames | undefined | Promise<AnalysisReadableNames | undefined>
  /** 本能力可声明的上下文限制（code + 可用事实集）。 */
  caveats?(input: AnalysisRunContext): readonly AnalysisContextCaveat[] | Promise<readonly AnalysisContextCaveat[]>
  /** 本能力上下文里的读数指标（code + 可用事实集）。 */
  contextMetrics?(input: AnalysisRunContext): readonly AnalysisContextMetric[] | Promise<readonly AnalysisContextMetric[]>
  /** 输出领域内容校验（在结构/语言/底线校验之后；只报规则，不判成败）。 */
  contentChecks?(input: AnalysisValidateContext<TOutput>):
    | readonly AnalysisContentCheckResult[]
    | undefined
    | Promise<readonly AnalysisContentCheckResult[] | undefined>
  /** 自审回合（回答校验）：只产 verdict，不做发布闸门。 */
  selfReview?(input: AnalysisSelfReviewContext<TOutput>):
    | AnalysisSelfReviewOutcome<TOutput>
    | undefined
    | Promise<AnalysisSelfReviewOutcome<TOutput> | undefined>
  /** 模块闸 / 显著性门闸：返回 proceed / skip / not-applicable。 */
  decideRun?(input: AnalysisDecisionContext): AnalysisRunDecision | Promise<AnalysisRunDecision>
  /** 本能力声明的档位（profile）表。 */
  profiles?: readonly AnalysisProfileDeclaration[]
  /** 多轮对话引擎的档位与问题钩子。 */
  dialogue?: AnalysisDialogueHooks
  /** 分析主流程前的多轮/新闻早对话钩子（§4.1.20.6 ②）；不认领返回 undefined。 */
  earlyDialogue?(input: Readonly<{
    run: AnalysisRun
    frozen: unknown
    laneHeld?: boolean
    model?: Readonly<{ providerId?: string; modelId?: string }>
    signal?: AbortSignal
  }>): Promise<unknown> | unknown
  /** 本分析档的署名角色与可用工具声明。 */
  agentRole?(input: AnalysisRunContext): AnalysisAgentRole | undefined | Promise<AnalysisAgentRole | undefined>
}>

/** 第 3 批：能力提供的四个基础钩子（加可选结论/work record），平台运行器只调它们。 */
export type AnalysisCapabilityHookBase<TOutput = unknown> = Readonly<{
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

/** 第 3 批可分步交付：只给已实现的基础方法，其余由产品过渡基础钩子补齐。 */
export type AnalysisCapabilityPartialHookBase<TOutput = unknown> = Partial<AnalysisCapabilityHookBase<TOutput>>

export type AnalysisCapabilityHooks<TOutput = unknown> = AnalysisCapabilityHookSlots<TOutput> & AnalysisCapabilityHookBase<TOutput> & Readonly<{
  capabilityId: string
  analysisKind: string
  analysisId: string
}>

/**
 * 能力侧先交付的槽位贡献（第 2 类批次）：平台不 import 能力，能力在
 * `capabilities/<name>/analysis/hooks.ts` 导出 `readonly AnalysisCapabilityHookContribution[]`，
 * 由生成物 `capabilityAnalysisHooks.ts` 汇总，产品装配在得到对应基础钩子后合并。
 * 贡献对象身份必须与基础钩子一致，合并后身份与基础钩子以基础为准。
 */
export type AnalysisCapabilityHookContribution<TOutput = unknown> = Readonly<{
  capabilityId: string
  analysisKind: string
  analysisId: string
  slots: AnalysisCapabilityHookSlots<TOutput>
  /**
   * 第 3 批：能力提供基础钩子（matchTrigger/buildPrompt/buildSnapshot/validateOutput，
   * 以及可选 buildConclusion/buildWorkRecord）。给了它就替代产品过渡基础钩子；未给时由产品装配兜底。
   */
  base?: AnalysisCapabilityPartialHookBase<TOutput>
}>

/** 能力 `analysis/hooks.ts` 导出数组的统一形状。 */
export type AnalysisCapabilityHookSet<TOutput = unknown> = readonly AnalysisCapabilityHookContribution<TOutput>[]

export type AnalysisHookMatch = Readonly<{
  hooks: AnalysisCapabilityHooks
  match: AnalysisTriggerMatch
}>

export interface AnalysisHookRegistry {
  register(hooks: AnalysisCapabilityHooks): void
  definitions(): readonly AnalysisCapabilityHooks[]
  matches(input: AnalysisTriggerInput): readonly AnalysisHookMatch[]
  resolve(input: AnalysisTriggerInput): AnalysisHookMatch | undefined
  /** 按能力声明的 triggerKeys / triggerOrigin 解析触发来源（最长前缀；冲突即 fail-closed）。 */
  triggerOriginOf(input: AnalysisTriggerInput): AnalysisTriggerOrigin | undefined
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
