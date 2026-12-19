/**
 * 分析事实的统一构造器：不绑定任何产品域，`domain` 由调用方以泛型传入，返回平台通用的
 * `AgentFact<TDomain>`。全仓只有这一处定义；产品/能力的投影只引用它。
 */
import type { AgentFact } from '@platform/ai/analysis-run/contracts/analysisEvidence'
import type { AnalysisComparability } from '@platform/ai/analysis-run/contracts/analysisOutput'

const CONTEXT_FACT_CONFIDENCE = 1

export function fact<TDomain extends string = string>(
  domain: TDomain,
  subject: string,
  metric: string,
  value: string | number | null,
  unit: string | null,
  sourceId: string,
  observedAt: string | null,
  asOf: string,
  comparability: AnalysisComparability,
  identitySuffix = '',
  options: Readonly<{ identityFromEventOnly?: boolean; subjectLabel?: string; sourceUrl?: string }> = {}
): AgentFact<TDomain> {
  // `identityFromEventOnly` is for observations whose collection instant changes on every
  // refresh (the 0xRouter macro route): with the instant in the identity, re-collecting the
  // same values produced a whole new set of facts, so the frozen "what changed" record read
  // as "everything removed + everything added" every 30 minutes. Domains whose time component
  // distinguishes data points (funding) keep the default.
  const identity = (options.identityFromEventOnly && identitySuffix
    ? [domain, subject, metric, identitySuffix]
    : [domain, subject, metric, observedAt ?? asOf, identitySuffix]).filter(Boolean).join('-')
  return {
    factId: `mi-fact-${identity}`.replace(/[^a-zA-Z0-9-]/g, '-'), domain, subject, metric, value, unit, sourceId, sourceLabel: sourceId, observedAt, asOf,
    freshness: 'fresh', confidence: CONTEXT_FACT_CONFIDENCE, comparability, evidenceRefId: null,
    // `subjectLabel` is how a fact is *said*, never which fact it is: it is not part of `factId`, and
    // the change diff compares values (design 141 §3.4). It exists for the calendar facts whose
    // subject is only their kind — `economic-indicator` tells a reader nothing about which release.
    ...(options.subjectLabel ? { subjectLabel: options.subjectLabel } : {}),
    ...(options.sourceUrl ? { sourceUrl: options.sourceUrl } : {})
  }
}
