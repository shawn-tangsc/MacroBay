import type {
  AnalysisConclusion,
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
const conclusionSection = analysisSectionFieldsOf<AnalysisConclusion & { newsImpact?: unknown }>({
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
