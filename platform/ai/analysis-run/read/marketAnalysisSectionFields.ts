import type {
  AnalysisConclusion,
  AnalysisConclusionDirection,
  Catalyst,
  DirectionAdvice,
  EvidenceClaim,
  FactClaim,
  Hypothesis,
  ReactionClaim,
  Scenario
} from '../contracts/analysisOutput'
import { analysisSectionFieldsOf } from '../contracts/analysisOutputShape'
import type { AnalysisSectionFields } from '../contracts/analysisOutputShape'

export type { AnalysisSectionFields }

/**
 * 模型输出各段的键表：写入侧（analysisOutputValidator）与渲染侧（时间轴清洗）读同一份。
 * 类型上多了字段或键名写错，这里由编译器逼着同步。
 */
export const marketAnalysisSectionFields = Object.freeze({
  nextCatalysts: analysisSectionFieldsOf<Catalyst>({ statement: true, evidenceRefIds: true }, { calendarEventKey: true }),
  knownFacts: analysisSectionFieldsOf<FactClaim>({ factId: true, statement: true, evidenceRefIds: true }, {}),
  marketReaction: analysisSectionFieldsOf<ReactionClaim>({ statement: true, factIds: true, evidenceRefIds: true }, {}),
  directions: analysisSectionFieldsOf<DirectionAdvice>({ horizon: true, direction: true, rationale: true, confidence: true, evidenceRefIds: true }, {}),
  transmissionHypotheses: analysisSectionFieldsOf<Hypothesis>({ statement: true, evidenceRefIds: true }, {}),
  supportingEvidence: analysisSectionFieldsOf<EvidenceClaim>({ statement: true, evidenceRefId: true }, {}),
  counterEvidence: analysisSectionFieldsOf<EvidenceClaim>({ statement: true, evidenceRefId: true }, {}),
  scenarios: analysisSectionFieldsOf<Scenario>({ asset: true, horizon: true, baseCase: true, conditions: true, invalidation: true, status: true }, {})
})

/**
 * 结论段：新输出必须写 `writtenKeys`；`readOnlyHistoricalKeys` 是旧摘要还在、
 * 渲染端必须认得但新输出不许写的键（`newsImpact`）。
 */
// 模型输出的结论仍必须写 direction；读侧容缺（没有方向题的档不写），所以类型上分开算。
const conclusionSection = analysisSectionFieldsOf<AnalysisConclusion & { direction: AnalysisConclusionDirection; newsImpact?: unknown }>({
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
  readOnlyHistoricalKeys: conclusionSection.optional,
  /** 读侧可以缺席的键：没有方向题的档（如戌狗）写出的结论不带 direction。 */
  readOptionalKeys: Object.freeze(['direction'])
})
