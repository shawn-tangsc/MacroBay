/** 语言无关的方向 key；界面按当前语言取标签。 */
export type AnalysisConclusionDirection = 'bullish' | 'bearish' | 'range' | 'undecided' | 'mixed'

export type AnalysisFreshness = 'fresh' | 'stale' | 'missing' | 'unavailable' | 'closed'
export type AnalysisComparability = 'comparable' | 'proxy' | 'not-comparable'
export type AnalysisScenarioHorizon = '0-15m' | '15m-2h' | '2h-24h' | '1d-3d'
export type AnalysisDirectionHorizon = 'short' | 'medium' | 'long'
export type AnalysisDirectionConfidence = 'low' | 'medium' | 'high'
export type AnalysisPredictionStatus = 'pending' | 'confirmed' | 'partially-confirmed' | 'invalidated' | 'expired' | 'insufficient-data'
export type AnalysisProseLanguage = 'zh-CN' | 'en-US'
export type EventGroupStatus = 'open' | 'monitoring' | 'closed' | 'superseded'

export type DirectionAdvice = Readonly<{
  horizon: AnalysisDirectionHorizon
  /** New runs write the language-neutral key; old summaries may hold the old Chinese term. */
  direction: string
  rationale: string
  confidence: AnalysisDirectionConfidence
  evidenceRefIds: readonly string[]
}>

export type AnalysisConclusion<TExtra extends object = {}> = Readonly<{
  /** 模型输出仍必须写（见 `marketAnalysisConclusionFields.writtenKeys`）；读侧容缺，供没有方向题的档。 */
  direction?: AnalysisConclusionDirection
  /** The one-sentence verdict: mechanism and its effect on the asset. */
  summary: string
  /** What moved since the previous snapshot; states "no change" instead of inventing one. */
  change: string
  /** Cause → intermediate variable → effect → conditions, as one readable chain. */
  causalChain: string
  /** Conditions under which this conclusion holds. */
  conditions: readonly string[]
  /** The macro side, when it carries part of the verdict. */
  macro: string | null
  /** Which side of the evidence is stronger, when that is worth stating. */
  evidenceStrength: string | null
  /** Gaps in the evidence and how each one limits confidence. */
  dataGaps: readonly string[]
}> & TExtra

export type FactClaim = Readonly<{ factId: string; statement: string; evidenceRefIds: readonly string[] }>
export type Hypothesis = Readonly<{ statement: string; evidenceRefIds: readonly string[] }>
export type ReactionClaim = Readonly<{ statement: string; factIds: readonly string[]; evidenceRefIds: readonly string[] }>
export type EvidenceClaim = Readonly<{ statement: string; evidenceRefId: string }>

/** 后续关注：一句话 + 依据证据，可选指向某场事件。 */
export type Catalyst = Readonly<{
  statement: string
  evidenceRefIds: readonly string[]
  calendarEventKey?: string
}>

/** 失效条件：引用快照里已经存在的事实或时刻，不是自由文本。 */
export type AnalysisInvalidation =
  | Readonly<{ kind: 'fact'; factId: string; relation: 'below' | 'above'; statement: string }>
  | Readonly<{ kind: 'instant'; at: string; statement: string }>

/** v1/v2 已存储的摘要里这一栏是字符串：读出来照旧显示，不回写成「未知」。 */
export type StoredInvalidation = AnalysisInvalidation | string

export function invalidationText(invalidation: StoredInvalidation): string {
  return typeof invalidation === 'string' ? invalidation : invalidation.statement
}

export type Scenario<TAsset extends string = string> = Readonly<{
  asset: TAsset
  horizon: AnalysisScenarioHorizon
  baseCase: string
  conditions: readonly string[]
  invalidation: StoredInvalidation
  status: 'pending'
}>

export type Prediction<TAsset extends string = string> = Readonly<{
  id: string
  schemaVersion: 1
  summaryId: string
  asset: TAsset
  horizonStart: string
  horizonEnd: string
  baseCase: string
  conditions: readonly string[]
  invalidation: string
  nextCatalyst: string | null
  status: AnalysisPredictionStatus
  verificationDueAt: string
  createdAt: string
}>

export type PredictionVerification = Readonly<{
  id: string
  predictionId: string
  status: AnalysisPredictionStatus
  evaluatedAt: string
  ruleVersion: 'prediction-verification.v1'
  evidenceRefs: readonly string[]
  reasonCode: string
  reason: string
}>

export const PREDICTION_LEDGER_SHAPE_POLICY = Object.freeze({
  maximumStoredConditions: 8,
  maximumStoredEvidenceRefs: 8
} as const)

/** 错因闭集；前五类是要的，第六个是诚实兜底。 */
export const predictionErrorClasses = Object.freeze([
  'wrong-leg', 'leg-missing-unreported', 'window-too-short', 'event-shock', 'judgement-wrong', 'unattributed'
] as const)
export type PredictionErrorClass = (typeof predictionErrorClasses)[number]

/** 代码能填的四档（其余两档只归人工/复盘）。 */
export const codeFillablePredictionErrorClasses = Object.freeze([
  'leg-missing-unreported', 'window-too-short', 'event-shock', 'unattributed'
] as const)

export type PredictionLedgerEntry<TAsset extends string = string> = Readonly<{
  predictionId: string
  schemaVersion: 1
  asset: TAsset
  horizonStart: string
  horizonEnd: string
  predicate: string | null
  conditionCount: number
  status: AnalysisPredictionStatus
  reasonCode: string
  ruleVersion: PredictionVerification['ruleVersion']
  evidenceRefs: readonly string[]
  evidenceRefCount: number
  predictionCreatedAt: string
  evaluatedAt: string
  legs?: readonly string[]
  errorClass?: PredictionErrorClass
}>

export type PredictionLedgerCondition = Readonly<{
  predicate: string | null
  conditionCount: number
  legs?: readonly string[]
  errorClass?: PredictionErrorClass
}>

export type EventGroup<TGroupType extends string = string> = Readonly<{
  id: string
  schemaVersion: 1
  status: EventGroupStatus
  groupType: TGroupType
  mergeKey: string
  firstObservedAt: string
  lastObservedAt: string
  reviewDeadlineAt: string
  eventRefs: readonly string[]
  triggerCount: number
  reviewCount: number
  currentSummaryId: string | null
  supersededByGroupId: string | null
  revision: number
  createdAt: string
  updatedAt: string
}>

export type TimelineEntry = Readonly<{
  id: string
  schemaVersion: 1
  eventGroupId: string
  analysisRunId: string | null
  kind: 'event' | 'analysis' | 'review' | 'prediction-update' | 'system'
  status: 'published' | 'stale' | 'superseded'
  occurredAt: string
  summaryRef: string | null
  safeTitle: string
  safeExcerpt: string | null
  direction?: AnalysisConclusionDirection | null
  version: number
}>

/**
 * 结论的失效条件（S5 §9.2）：早先由预测行承载（`get_latest_conclusion` 从预测表拼出来），
 * 预测表退役后随结论 payload 保存，不建表、不验证。
 */
export type ConclusionInvalidation = Readonly<{
  asset: string
  horizonEnd: string
  text: string
}>

export type AnalysisOutputRedaction = Readonly<{ path: string; pattern: string }>

/** §9.45 分析输出可选观点卡（存在=分析师决定送进观点池；只查形状，不设内容门禁）。 */
export type AnalysisPostCard = Readonly<{ text: string }>

/**
 * 摘要的通用信封与公共段落。
 *
 * 能力专属字段（例如另一个能力的结构化 work）不进平台类型：由 `TExtra` 扩展形状承载，
 * 平台运行器只认识这里列出的公共键。
 */
export type AnalysisSummary<
  TKind extends string = string,
  TExtra extends object = {},
  TAsset extends string = string,
  TConclusionExtra extends object = {}
> = Readonly<{
  id: string
  /** 1 = 没有语言字段；2 = 带 proseLanguage；3 = 失效条件换成引用快照的结构。 */
  schemaVersion: 1 | 2 | 3
  analysisKind?: TKind
  analysisRunId: string
  proseLanguage?: AnalysisProseLanguage
  eventGroupId: string
  version: number
  /** Legacy free text from summaries before the structured conclusion existed. */
  eventAssessment?: string
  conclusion?: AnalysisConclusion<TConclusionExtra>
  knownFacts: readonly FactClaim[]
  transmissionHypotheses: readonly Hypothesis[]
  marketReaction: readonly ReactionClaim[]
  supportingEvidence: readonly EvidenceClaim[]
  counterEvidence: readonly EvidenceClaim[]
  scenarios: readonly Scenario<TAsset>[]
  directions: readonly DirectionAdvice[]
  nextCatalysts: readonly Catalyst[]
  dataCaveats: readonly string[]
  evidenceRefs: readonly string[]
  /** 失效条件（每标的 × 期限一条，与早先预测行的 `invalidation` 同义同值）；旧记录没有它照读。 */
  invalidation?: readonly ConclusionInvalidation[]
  judged?: Readonly<{ state: 'judged' | 'undecided'; reasonCode?: string }>
  /** §9.45：分析产出附带的观点卡；旧记录没有照读，缺席/空=不送。 */
  postCard?: AnalysisPostCard
  createdAt: string
}> & TExtra

export function isAnalysisCanonicalUtc(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) return false
  try {
    return new Date(value).toISOString() === value
  } catch {
    return false
  }
}

/** 合法有限数。`-0` 算：它在 JSON 里就是 `0`；`NaN`/`±Infinity` 仍拒。 */
export function isAnalysisFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}
