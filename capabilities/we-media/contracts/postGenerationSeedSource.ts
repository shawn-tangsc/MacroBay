import type { PostGenerationSeedCandidate } from '@platform/ai/agent/capabilities/postGeneration'

import type { CandidateSourceKind } from './candidate'
import { isInternalAnalysisSourceRef } from './postAnalysisEvidence'

/** §9.45.4：平台 seed 候选的 additive 来源字段（平台类型补齐前由本线先按契约消费）。 */
export type PostGenerationSeedSourceFields = Readonly<{
  sourceKind?: CandidateSourceKind
  sourceRef?: string
  sourceLabel?: string
  providerLabel?: string
}>

export type PostGenerationSeedCandidateWithSource = PostGenerationSeedCandidate & PostGenerationSeedSourceFields

function fieldString(seed: PostGenerationSeedCandidate, key: string): string | undefined {
  const value = (seed as unknown as Readonly<Record<string, unknown>>)[key]
  return typeof value === 'string' && value.trim() !== '' ? value : undefined
}

export function seedSourceFieldsOf(seed: PostGenerationSeedCandidate): PostGenerationSeedSourceFields {
  const sourceKind = fieldString(seed, 'sourceKind')
  const sourceRef = fieldString(seed, 'sourceRef')
  const sourceLabel = fieldString(seed, 'sourceLabel')
  const providerLabel = fieldString(seed, 'providerLabel')
  return Object.freeze({
    ...(sourceKind === undefined ? {} : { sourceKind: sourceKind as CandidateSourceKind }),
    ...(sourceRef === undefined ? {} : { sourceRef }),
    ...(sourceLabel === undefined ? {} : { sourceLabel }),
    ...(providerLabel === undefined ? {} : { providerLabel })
  })
}

export function isInternalAnalysisSeed(seed: PostGenerationSeedCandidate): boolean {
  const fields = seedSourceFieldsOf(seed)
  return fields.sourceKind === 'analysis' && isInternalAnalysisSourceRef(fields.sourceRef)
}

export function seedCandidatesContainInternalAnalysis(
  seeds: readonly PostGenerationSeedCandidate[] | undefined
): boolean {
  return seeds !== undefined && seeds.some((seed) => isInternalAnalysisSeed(seed))
}
