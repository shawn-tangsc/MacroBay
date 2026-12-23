/**
 * 引用判据的通用部分：引用的 factId 与 evidenceRefId 必须都在冻结快照里。
 * 只读快照与输出里的 id，不读给读者看的那句话。
 */
export type ReferenceBearingOutput = Readonly<{
  knownFacts: readonly Readonly<{ factId: string; evidenceRefIds: readonly string[] }>[]
  transmissionHypotheses: readonly Readonly<{ evidenceRefIds: readonly string[] }>[]
  marketReaction: readonly Readonly<{ factIds: readonly string[]; evidenceRefIds: readonly string[] }>[]
  supportingEvidence: readonly Readonly<{ evidenceRefId: string }>[]
  counterEvidence: readonly Readonly<{ evidenceRefId: string }>[]
  nextCatalysts: readonly Readonly<{ evidenceRefIds: readonly string[] }>[]
  directions?: readonly Readonly<{ evidenceRefIds: readonly string[] }>[]
  evidenceRefs: readonly string[]
}>

/** 每条引用都必须是冻结快照里真的有的 id：事实 id 与证据引用 id 各一组。 */
export function hasKnownReferences(
  output: ReferenceBearingOutput,
  factIds: ReadonlySet<string>,
  evidenceRefIds: ReadonlySet<string>
): boolean {
  const referencedFactIds = [
    ...output.knownFacts.map((claim) => claim.factId),
    ...output.marketReaction.flatMap((claim) => claim.factIds)
  ]
  const referencedEvidenceIds = [
    ...output.knownFacts.flatMap((claim) => claim.evidenceRefIds),
    ...output.transmissionHypotheses.flatMap((claim) => claim.evidenceRefIds),
    ...output.marketReaction.flatMap((claim) => claim.evidenceRefIds),
    ...output.supportingEvidence.map((claim) => claim.evidenceRefId),
    ...output.counterEvidence.map((claim) => claim.evidenceRefId),
    ...output.nextCatalysts.flatMap((claim) => claim.evidenceRefIds),
    ...(output.directions ?? []).flatMap(entry => entry.evidenceRefIds),
    ...output.evidenceRefs
  ]
  return referencedFactIds.every((reference) => factIds.has(reference)) &&
    referencedEvidenceIds.every((reference) => evidenceRefIds.has(reference))
}
