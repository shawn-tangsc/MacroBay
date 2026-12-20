import type { AgentFact, EvidenceSnapshot } from '../contracts/analysisEvidence'
import type { MarketAnalysisReadableLocale, MarketAnalysisReadableNames } from '../contracts/analysisReadableText'
import { readableAnalysisFactValue, readableAnalysisName } from '../contracts/analysisReadableText'
import { describeSnapshotChange } from '../freeze/snapshotChange'
import type { AnalysisReferenceMap } from './referenceHandles'

/**
 * 模型输入里那条事实该怎么向模型呈现：可读名、可读值、引用句柄与可入「价格反应」的标注。
 *
 * 判据与领域文案由调用方注入（能力公开入口），平台只负责把事实渲染成稳定字段顺序，
 * 不认识任何域、指标或词条。
 */
export type AnalysisModelReactionPredicate = (fact: Readonly<{ metric: string; freshness: string; comparability: string }>) => boolean

export type AnalysisModelFactRenderOptions = Readonly<{
  vocabulary: MarketAnalysisReadableNames
  language: MarketAnalysisReadableLocale
  references: AnalysisReferenceMap
  isMarketReactionFact: AnalysisModelReactionPredicate
  marketReactionFactCoverageIncomplete: AnalysisModelReactionPredicate
  /** 证据引用 → 日历事件键；不适用时返回 null。域前缀由调用方判断。 */
  calendarEventKeyOfEvidenceRef: (evidenceRefId: string | null) => string | null
}>

export function renderAnalysisModelFacts(
  facts: readonly AgentFact<string>[],
  options: AnalysisModelFactRenderOptions
): readonly Record<string, unknown>[] {
  return facts.map(fact => {
    const calendarEventKey = options.calendarEventKeyOfEvidenceRef(fact.evidenceRefId ?? null)
    return {
      factRef: options.references.factHandleById.get(fact.factId) ?? fact.factId,
      domain: readableAnalysisName(options.vocabulary, 'domain', fact.domain),
      ...(fact.subject ? { subject: readableAnalysisName(options.vocabulary, 'subject', fact.subject) } : {}),
      metric: readableAnalysisName(options.vocabulary, 'metric', fact.metric),
      value: readableAnalysisFactValue(options.vocabulary, fact.metric, fact.value, fact.unit, options.language),
      observedAt: fact.observedAt,
      asOf: fact.asOf,
      freshness: fact.freshness,
      ...(fact.confidence === undefined ? {} : { confidence: fact.confidence }),
      comparability: readableAnalysisName(options.vocabulary, 'comparability', fact.comparability),
      marketReactionEligible: options.isMarketReactionFact(fact),
      ...(options.isMarketReactionFact(fact) && options.marketReactionFactCoverageIncomplete(fact)
        ? { marketReactionCoverageIncomplete: true }
        : {}),
      evidenceRef: fact.evidenceRefId ? options.references.evidenceHandleById.get(fact.evidenceRefId) ?? fact.evidenceRefId : null,
      ...(calendarEventKey === null ? {} : { calendarEventKey })
    }
  })
}

/**
 * 模型提示词里用户消息的 JSON 载荷（除产品/能力自己追加的字段外）。
 *
 * `beforeChange`（例如触发指针）插在 `evidenceRefs` 与 `change` 之间，`afterChange`
 * （例如盘口、显著性触发）接在 `change` 之后；调用方决定内容与键序，平台只保证基础键稳定。
 */
export type AnalysisModelPromptPayloadInput = Readonly<{
  snapshot: EvidenceSnapshot
  language: MarketAnalysisReadableLocale
  vocabulary: MarketAnalysisReadableNames
  references: AnalysisReferenceMap
  isMarketReactionFact: AnalysisModelReactionPredicate
  marketReactionFactCoverageIncomplete: AnalysisModelReactionPredicate
  calendarEventKeyOfEvidenceRef: (evidenceRefId: string | null) => string | null
  beforeChange?: Readonly<Record<string, unknown>>
  afterChange?: Readonly<Record<string, unknown>>
}>

export function buildAnalysisModelPromptPayload(input: AnalysisModelPromptPayloadInput): Readonly<Record<string, unknown>> {
  const { snapshot, language, vocabulary, references } = input
  return {
    schemaVersion: snapshot.schemaVersion,
    profileId: snapshot.profileId,
    asOf: snapshot.asOf,
    dataCutoff: snapshot.dataCutoff,
    facts: renderAnalysisModelFacts(snapshot.facts ?? [], {
      vocabulary,
      language,
      references,
      isMarketReactionFact: input.isMarketReactionFact,
      marketReactionFactCoverageIncomplete: input.marketReactionFactCoverageIncomplete,
      calendarEventKeyOfEvidenceRef: input.calendarEventKeyOfEvidenceRef
    }),
    // A sparse snapshot must still produce a prompt: this boundary used to pass a missing
    // collection straight through to JSON.stringify, and throwing here would fail the run.
    missingDomains: (snapshot.missingDomains ?? []).map(domain => readableAnalysisName(vocabulary, 'domain', domain)),
    caveats: (snapshot.caveats ?? []).map(caveat => readableAnalysisName(vocabulary, 'caveat', caveat)),
    // Handles and the reader-facing fields only: the stored encodings stay on this side.
    evidenceRefs: (snapshot.evidenceRefs ?? []).map(ref => ({
      evidenceRef: references.evidenceHandleById.get(ref.evidenceRefId) ?? ref.evidenceRefId,
      sourceLabel: ref.sourceLabel,
      occurredAt: ref.occurredAt,
      publishedAt: ref.publishedAt
    })),
    ...(input.beforeChange ?? {}),
    change: snapshot.change ? describeSnapshotChange(snapshot.change, vocabulary, language) : 'unavailable',
    ...(input.afterChange ?? {})
  }
}
