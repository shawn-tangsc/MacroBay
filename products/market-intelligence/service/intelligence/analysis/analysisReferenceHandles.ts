import type { EvidenceClaim } from '../../../contracts/marketAnalysisContracts'

/**
 * Short handles for the frozen snapshot's machine references.
 *
 * The prompt used to hand the model the real `factId`/`evidenceRefId` and require it to echo them
 * verbatim. They are long and near-identical — `mi-fact-capital-BTC-etf-net-flow-usd-2026-08-31T00-00-00-000Z-2026-08-31`
 * differs from its neighbours only by a date, and `query:0xrouter:capital:BTC:etf-net-flow-usd:2026-08-31T00:00:00.000Z:98`
 * only by a trailing counter. One mistyped character made the whole output unrunnable
 * (`unknown-reference`, the rule the rejected run reported), and a *plausible* mistake that lands
 * on a neighbouring id would have been accepted with the wrong evidence — silently.
 *
 * So the model now quotes `f12` / `e7` and this module puts the real ids back before anything is
 * validated or stored. The map is derived from the snapshot in a stable order, so the prompt and
 * the validator agree without persisting it, and the published summary still carries the real ids
 * the audit trail needs.
 */
export const analysisReferenceHandlePolicy = Object.freeze({
  version: 'marketAnalysisReferenceHandles.v1',
  factPrefix: 'f',
  evidencePrefix: 'e'
})

export type AnalysisReferenceMap = Readonly<{
  factHandleById: ReadonlyMap<string, string>
  evidenceHandleById: ReadonlyMap<string, string>
  factIdByHandle: ReadonlyMap<string, string>
  evidenceIdByHandle: ReadonlyMap<string, string>
}>

export function buildAnalysisReferenceMap(input: Readonly<{
  facts: readonly Readonly<{ factId: string }>[]
  evidenceRefs: readonly Pick<EvidenceClaim, 'evidenceRefId'>[]
}>): AnalysisReferenceMap {
  const factIds = [...new Set(input.facts.map(fact => fact.factId))].sort()
  const evidenceIds = [...new Set(input.evidenceRefs.map(ref => ref.evidenceRefId))].sort()
  const factHandleById = new Map(factIds.map((id, index) => [id, `${analysisReferenceHandlePolicy.factPrefix}${index + 1}`]))
  const evidenceHandleById = new Map(evidenceIds.map((id, index) => [id, `${analysisReferenceHandlePolicy.evidencePrefix}${index + 1}`]))
  return {
    factHandleById,
    evidenceHandleById,
    factIdByHandle: new Map([...factHandleById].map(([id, handle]) => [handle, id])),
    evidenceIdByHandle: new Map([...evidenceHandleById].map(([id, handle]) => [handle, id]))
  }
}

/**
 * Puts the real ids back into a model output that quoted handles.
 *
 * A value that is already a real id is kept as it is, so an output that echoed the stored encoding
 * (an older prompt, a hand-written fixture) still validates. A handle is matched after trimming and
 * lower-casing, because that is the kind of variation a model produces; anything unrecognised is
 * left alone on purpose, so the existing rules still report it as an unknown reference instead of
 * this function quietly inventing a reference.
 */
export function resolveAnalysisReferences<T>(output: T, map: AnalysisReferenceMap): T {
  const factIds = new Set(map.factHandleById.keys())
  const evidenceIds = new Set(map.evidenceHandleById.keys())
  const resolveFact = (value: string): string => resolveReference(value, map.factIdByHandle, factIds)
  const resolveEvidence = (value: string): string => resolveReference(value, map.evidenceIdByHandle, evidenceIds)
  const record = output as Record<string, unknown>

  const rewriteClaims = <C extends Record<string, unknown>>(claims: unknown, rewrite: (claim: C) => C): unknown =>
    Array.isArray(claims) ? claims.map(claim => (claim && typeof claim === 'object' ? rewrite(claim as C) : claim)) : claims

  return {
    ...output,
    ...(Array.isArray(record.knownFacts) ? {
      knownFacts: rewriteClaims(record.knownFacts, claim => ({
        ...claim,
        /**
         * `factRef` 是**输入**里的叫法，输出契约要求键名叫 `factId`。模型偶尔照着输入写成
         * `factRef`，于是整份输出在形状校验处被拒（2026-11-30：一次运行三次调用里两次这么写）。
         * 两边的值在同一套句柄空间里，所以这里把同义键认得下，值仍要能解析到真实 id。
         * 形状校验随后看到的仍是 `factId`，不放过任何编造的句柄。
         */
        ...(typeof claim.factId === 'string' ? { factId: resolveFact(claim.factId) }
          : typeof (claim as Record<string, unknown>).factRef === 'string'
            ? { factId: resolveFact((claim as Record<string, unknown>).factRef as string) }
            : {}),
        ...(Array.isArray(claim.evidenceRefIds) ? { evidenceRefIds: claim.evidenceRefIds.map(entry => typeof entry === 'string' ? resolveEvidence(entry) : entry) } : {})
      }))
    } : {}),
    // The operation directions cite evidence by handle like every other claim: the model is told to
    // use `e1..eM`, so an unresolvable handle here would fail the whole conclusion.
    ...(Array.isArray(record.directions) ? {
      directions: rewriteClaims(record.directions, claim => ({
        ...claim,
        ...(Array.isArray(claim.evidenceRefIds) ? { evidenceRefIds: claim.evidenceRefIds.map(entry => typeof entry === 'string' ? resolveEvidence(entry) : entry) } : {})
      }))
    } : {}),
    ...(Array.isArray(record.transmissionHypotheses) ? {
      transmissionHypotheses: rewriteClaims(record.transmissionHypotheses, claim => ({
        ...claim,
        ...(Array.isArray(claim.evidenceRefIds) ? { evidenceRefIds: claim.evidenceRefIds.map(entry => typeof entry === 'string' ? resolveEvidence(entry) : entry) } : {})
      }))
    } : {}),
    ...(Array.isArray(record.marketReaction) ? {
      marketReaction: rewriteClaims(record.marketReaction, claim => ({
        ...claim,
        ...(Array.isArray(claim.factIds) ? { factIds: claim.factIds.map(entry => typeof entry === 'string' ? resolveFact(entry) : entry) } : {}),
        ...(Array.isArray(claim.evidenceRefIds) ? { evidenceRefIds: claim.evidenceRefIds.map(entry => typeof entry === 'string' ? resolveEvidence(entry) : entry) } : {})
      }))
    } : {}),
    ...(Array.isArray(record.supportingEvidence) ? {
      supportingEvidence: rewriteClaims(record.supportingEvidence, claim => ({ ...claim, ...(typeof claim.evidenceRefId === 'string' ? { evidenceRefId: resolveEvidence(claim.evidenceRefId) } : {}) }))
    } : {}),
    ...(Array.isArray(record.counterEvidence) ? {
      counterEvidence: rewriteClaims(record.counterEvidence, claim => ({ ...claim, ...(typeof claim.evidenceRefId === 'string' ? { evidenceRefId: resolveEvidence(claim.evidenceRefId) } : {}) }))
    } : {}),
    ...(Array.isArray(record.nextCatalysts) ? {
      nextCatalysts: rewriteClaims(record.nextCatalysts, claim => ({
        ...claim,
        ...(Array.isArray(claim.evidenceRefIds) ? { evidenceRefIds: claim.evidenceRefIds.map(entry => typeof entry === 'string' ? resolveEvidence(entry) : entry) } : {})
      }))
    } : {}),
    // 失效条件里的 `factId` 与别处一样是模型引用的句柄：存下来之前换回真实 id，校验与审计
    // 看到的是同一个东西。旧记录里这一栏可能是字符串（v1/v2），原样留着。
    ...(Array.isArray(record.scenarios) ? {
      scenarios: record.scenarios.map(scenario => {
        if (!scenario || typeof scenario !== 'object') return scenario
        const entry = scenario as Record<string, unknown>
        const invalidation = entry.invalidation
        if (!invalidation || typeof invalidation !== 'object' || (invalidation as Record<string, unknown>).kind !== 'fact') return scenario
        const factId = (invalidation as Record<string, unknown>).factId
        return typeof factId === 'string'
          ? { ...entry, invalidation: { ...(invalidation as Record<string, unknown>), factId: resolveFact(factId) } }
          : scenario
      })
    } : {}),
    ...(Array.isArray(record.evidenceRefs) ? { evidenceRefs: record.evidenceRefs.map(entry => typeof entry === 'string' ? resolveEvidence(entry) : entry) } : {})
  } as T
}

function resolveReference(value: string, byHandle: ReadonlyMap<string, string>, knownIds: ReadonlySet<string>): string {
  if (knownIds.has(value)) return value
  return byHandle.get(value.trim().toLowerCase()) ?? value
}
