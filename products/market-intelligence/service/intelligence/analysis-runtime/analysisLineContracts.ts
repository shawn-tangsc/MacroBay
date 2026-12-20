import type { StructuredModelMessage } from '@platform/ai/invocation/structuredModelInvocationTypes'
import type { AnalysisKind } from '@platform/ai/analysis-run/contracts/analysisKinds'
import type { EvidenceSnapshot } from '@platform/ai/analysis-run/contracts/analysisEvidence'
import type {
  AnalysisOutputRedaction,
  AnalysisSummary,
  Prediction,
  TimelineEntry
} from '@platform/ai/analysis-run/contracts/analysisOutput'
import type { AnalysisRun } from '@platform/ai/analysis-run/contracts/analysisRun'

/**
 * 过渡期产品分析线契约（原平台 `line/contracts.ts` 迁入产品装配，随 B4-4/A9 旧线退场一起删）。
 * 平台运行器的新契约在 `contracts/hooks` 与 `run/hooksAnalysisDriver`；这里只服务尚未删完的
 * 产品 `analysisLines`/`marketRuntimeLine` 过渡类型，不再从平台导出。
 */
/** 一条分析线写库时依赖的仓库端口；领域副作用由能力的 `TExtra` 扩展。 */
export type AnalysisLineRepository<
  TSummary = AnalysisSummary,
  TPrediction = Prediction,
  TTimeline = TimelineEntry
> = Readonly<{
  commitSuccessfulAnalysis: (input: Readonly<{
    runId: string
    summary: TSummary
    predictions: readonly TPrediction[]
    timeline?: TTimeline
    recordGroupPointer?: boolean
  }>) => void
  recordPushOutcome?: (value: Readonly<{
    runId: string
    state: 'pushed' | 'skipped' | 'failed'
    reason?: string
    recordedAt: string
  }>) => void
  latestSummaryVersion?: (eventGroupId: string) => number
  getEventGroup?: (id: string) => Readonly<{ currentSummaryId: string | null }> | undefined
  getSummary?: (id: string) => Readonly<{ version: number }> | undefined
  triggerReasonOf?: (runId: string) => string | undefined
}>

/** 持久化回调的公共外壳；能力/产品把领域字段放进 `TExtra`。 */
export type AnalysisLinePersistDeps<
  TExtra extends object = {},
  TSnapshot = EvidenceSnapshot,
  TSummary = AnalysisSummary,
  TPrediction = Prediction,
  TTimeline = TimelineEntry
> = Readonly<{
  repository: AnalysisLineRepository<TSummary, TPrediction, TTimeline>
  snapshot: TSnapshot
  now: string
  idFactory: () => string
}> & TExtra

/** 一次运行在提示词与校验时读得到的公共环境。 */
export type AnalysisLineContext<TExtra extends object = {}> = Readonly<{
  timeZone: string
  settleContent?: boolean
  proseLanguage?: 'zh-CN' | 'en-US'
}> & TExtra

/** 校验结果公共信封；领域段落/注记/拒收标注由调用方参数化。 */
export type AnalysisLineValidationResult<
  TValue = unknown,
  TParagraphs = unknown,
  TRedaction = AnalysisOutputRedaction,
  TNotApplicable = unknown,
  TContentNote = unknown
> =
  | Readonly<{
    ok: true
    value: TValue
    paragraphs?: TParagraphs
    identityLine?: string
    redactions: readonly TRedaction[]
    notApplicable?: readonly TNotApplicable[]
    contentNotes?: readonly TContentNote[]
  }>
  | Readonly<{
    ok: false
    errorCode: string
    rule?: string
    detail?: string
    redactions?: readonly TRedaction[]
  }>

/** 一条解析线的公共契约；摘要/上下文/证据等具体类型由能力/产品参数化。 */
export type AnalysisLine<
  TPersistDeps,
  TSnapshot,
  TSignificanceSignal,
  TSessionInput,
  TContext,
  TFocus,
  TEvidence,
  TOutput = unknown,
  TParagraphs = unknown,
  TRedaction = AnalysisOutputRedaction,
  TNotApplicable = unknown,
  TContentNote = unknown,
  TRun = AnalysisRun
> = Readonly<{
  analysisKind: AnalysisKind
  promptVersion: string
  skillVersion: string
  outputSchemaVersion: 1 | 2 | 3
  buildMessages: (
    snapshot: TSnapshot,
    significanceSignals: readonly TSignificanceSignal[],
    session: TSessionInput | undefined,
    context: TContext
  ) => StructuredModelMessage[]
  validate: (
    raw: string,
    evidence: TEvidence,
    focus: TFocus | undefined,
    context: TContext
  ) => AnalysisLineValidationResult<TOutput, TParagraphs, TRedaction, TNotApplicable, TContentNote>
  repairableRejections: ReadonlySet<string>
  persist: (run: TRun, output: TOutput, deps: TPersistDeps) => Promise<void>
}>
