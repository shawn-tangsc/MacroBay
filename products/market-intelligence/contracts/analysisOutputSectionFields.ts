/**
 * 模型输出的**段落级键表**：一个段里每条记录允许出现哪些键。
 *
 * 为什么要有这一份：写入侧（`analysisOutputValidator` 的 `hasExactKeys`）与渲染侧
 * （`marketAnalysisTimelineSanitizers` 的精确键集）各自手抄「这一段认哪些键」——两边是同一件
 * 事实的两份抄本。写入侧给某个段加一个可选字段，渲染侧没跟上，整份摘要就被判成不可读，
 * 读者看到「读取失败」。2026-11-30 的 `nextCatalysts[].calendarEventKey` 就是这么坏的
 * （写入侧 `isCatalyst` 允许、渲染侧精确键集不认），此前还踩过一次 `moduleId`、一次
 * `analysisKind`。同一形状第四次之前，把键表收成一份，两边读它。
 *
 * **来源是契约类型本身**：`Record<必填键, true>` / `Record<可选键, true>` 让编译器核账——
 * 类型上多了字段、或键名写错，这里当场 `tsc` 红，不必等真人想起来补白名单。
 *
 * 方向：本文件在 `contracts/`，服务端与渲染端都能 import；反方向（服务端 import 渲染端）
 * 会把渲染层的依赖拖进主进程，不做。
 */
import type { AnalysisConclusion, Catalyst, DirectionAdvice, EvidenceClaim, FactClaim, Hypothesis, ReactionClaim, Scenario } from '@capabilities/briefing/browser'

/** 类型上必填的键（去掉可选修饰后仍必须给出的那些）。 */
type RequiredKeys<T> = { [K in keyof T]-?: object extends Pick<T, K> ? never : K }[keyof T] & string

/** 类型上可选的键（`?` 的那些）。 */
type OptionalKeys<T> = { [K in keyof T]-?: object extends Pick<T, K> ? K : never }[keyof T] & string

export type AnalysisSectionFields = Readonly<{
  /** 必须出现的键。 */
  required: readonly string[]
  /** 可以出现、也可以缺席的键。 */
  optional: readonly string[]
}>

function sectionFields<T>(
  required: Readonly<Record<RequiredKeys<T>, true>>,
  optional: Readonly<Record<OptionalKeys<T>, true>>
): AnalysisSectionFields {
  return Object.freeze({
    required: Object.freeze(Object.keys(required)),
    optional: Object.freeze(Object.keys(optional))
  })
}

/**
 * 每段的键表。加一段就加一条；改一段的字段就改它对应的契约类型，这里由编译器逼着同步。
 *
 * 只收**模型写的记录**（摘要里的段落条目）。信封字段、数据库列、投影字段各有自己的键表
 * （`analysisSummaryFields` / `marketAnalysisRunViewFields` / `marketAnalysisTimelineEntryFields`）。
 */
export const marketAnalysisSectionFields = Object.freeze({
  /** 后续关注：一句话 + 依据证据，可选指向日历上某一场。 */
  nextCatalysts: sectionFields<Catalyst>({ statement: true, evidenceRefIds: true }, { calendarEventKey: true }),
  /** 事实登记：一条快照事实 + 它依据的证据引用。 */
  knownFacts: sectionFields<FactClaim>({ factId: true, statement: true, evidenceRefIds: true }, {}),
  /** 市场反应：价格反应一句话 + 它引用的事实与证据。 */
  marketReaction: sectionFields<ReactionClaim>({ statement: true, factIds: true, evidenceRefIds: true }, {}),
  /** 操作方向：一段一个周期，理由 + 置信 + 依据证据。 */
  directions: sectionFields<DirectionAdvice>({ horizon: true, direction: true, rationale: true, confidence: true, evidenceRefIds: true }, {}),
  /** 传导假设：一句话 + 它依据的证据引用。 */
  transmissionHypotheses: sectionFields<Hypothesis>({ statement: true, evidenceRefIds: true }, {}),
  /** 支撑证据 / 反向证据：一句话 + 一条证据引用（两段共用同一个判据，键表也各有一份）。 */
  supportingEvidence: sectionFields<EvidenceClaim>({ statement: true, evidenceRefId: true }, {}),
  counterEvidence: sectionFields<EvidenceClaim>({ statement: true, evidenceRefId: true }, {}),
  /**
   * 情景：资产 + 周期 + 基本情形 + 触发条件 + 失效条件 + 状态。
   *
   * 失效条件在旧记录里是一句话（`StoredInvalidation` 的字符串那支），新记录是引用快照事实或时刻的
   * 结构——键集只约束**这一段自己的六个键**，失效条件内部形状由校验器与渲染端各自容忍两种。
   */
  scenarios: sectionFields<Scenario>({ asset: true, horizon: true, baseCase: true, conditions: true, invalidation: true, status: true }, {})
})

/**
 * 结论这一段要分两组看，因为这里的不对称是**有意的**，不该藏在一个「可选键」参数里：
 *
 * - `writtenKeys`：新输出必须写、写入侧判据只认这些。类型上的必填键就是这一组。
 * - `readOnlyHistoricalKeys`：旧摘要里还在、渲染端必须认得，但**新输出带它就是自造字段**。
 *   `newsImpact` 是 R37 给触发型分析加的（schema 3），R39 C 从市场线契约里移除，类型上留成
 *   optional 并注明「只读历史」；所以它落在这一组，而不是消失——删掉它，旧摘要就整份读不出。
 *
 * 两组都由契约类型算出来：类型上加必填字段进 `writtenKeys`，新增/保留的可选字段进
 * `readOnlyHistoricalKeys`，两边都不会漏。
 */
const conclusionSection = sectionFields<AnalysisConclusion>({
  direction: true,
  summary: true,
  change: true,
  causalChain: true,
  conditions: true,
  macro: true,
  evidenceStrength: true,
  dataGaps: true
}, { newsImpact: true })

export const marketAnalysisConclusionFields = Object.freeze({
  writtenKeys: conclusionSection.required,
  readOnlyHistoricalKeys: conclusionSection.optional
})
