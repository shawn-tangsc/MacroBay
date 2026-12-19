import { createHash } from 'node:crypto'

import { ANALYSIS_ERROR_CODES } from '../contracts/analysisErrorCodes'
import { isAnalysisFiniteNumber } from '../contracts/analysisOutput'
import type { AnalysisPhase } from '../contracts/analysisRun'

export type AnalysisIdempotencyInput = Readonly<{
  eventGroupId: string
  snapshotHash: string
  analysisPhase: AnalysisPhase
  triggerKey: string
}>

export function canonicalizeAnalysisJson(value: unknown): string {
  return JSON.stringify(canonicalize(value))
}

export function hashAnalysisJson(value: unknown): string {
  return createHash('sha256').update(canonicalizeAnalysisJson(value)).digest('hex')
}

export function buildAnalysisIdempotencyKey(input: AnalysisIdempotencyInput): string {
  return hashAnalysisJson(input)
}

export type AnalysisSnapshotHashInput = Readonly<{
  profileId: string
  asOf: string
  dataCutoff: string
  facts: readonly unknown[]
  missingDomains: readonly string[]
  caveats: readonly string[]
  evidenceRefs: readonly unknown[]
}>

/** 只投影 snapshotHash 覆盖的字段；派生 change 记录不入哈希。 */
export function snapshotHashInput(snapshot: Readonly<{
  profileId: string
  asOf: string
  dataCutoff: string
  facts: readonly unknown[]
  missingDomains: readonly string[]
  caveats: readonly string[]
  evidenceRefs: readonly unknown[]
}>): AnalysisSnapshotHashInput {
  return {
    profileId: snapshot.profileId,
    asOf: snapshot.asOf,
    dataCutoff: snapshot.dataCutoff,
    facts: snapshot.facts,
    missingDomains: snapshot.missingDomains,
    caveats: snapshot.caveats,
    evidenceRefs: snapshot.evidenceRefs
  }
}

export function buildAnalysisSnapshotHash(input: AnalysisSnapshotHashInput): string {
  return hashAnalysisJson({
    profileId: input.profileId,
    asOf: input.asOf,
    dataCutoff: input.dataCutoff,
    facts: [...input.facts].sort(compareByIdentityKeys(['domain', 'factId'])),
    missingDomains: [...input.missingDomains].sort(),
    caveats: [...input.caveats].sort(),
    evidenceRefs: [...input.evidenceRefs].sort(compareByIdentity('evidenceRefId'))
  })
}

/**
 * 证据指纹：只由事实与证据引用决定，不含 asOf/dataCutoff/caveats。
 */
export function buildEvidenceFingerprint(input: Readonly<{
  facts: readonly unknown[]
  evidenceRefs: readonly unknown[]
}>): string {
  return hashAnalysisJson({
    facts: [...input.facts].sort(compareByIdentityKeys(['domain', 'factId'])),
    evidenceRefs: [...input.evidenceRefs].sort(compareByIdentity('evidenceRefId'))
  })
}

function canonicalize(value: unknown, path = '$'): unknown {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value
  if (typeof value === 'number') {
    if (value === 0) return 0
    if (!isAnalysisFiniteNumber(value)) {
      throw new Error(`${ANALYSIS_ERROR_CODES.invalidOutputSchema}:${path}=${describeNonCanonical(value)}`)
    }
    return value
  }
  if (Array.isArray(value)) return value.map((item, index) => canonicalize(item, `${path}[${index}]`))
  if (!isPlainRecord(value)) {
    throw new Error(`${ANALYSIS_ERROR_CODES.invalidOutputSchema}:${path}=${describeNonCanonical(value)}`)
  }
  return Object.keys(value).sort().reduce<Record<string, unknown>>((result, key) => {
    if (value[key] === undefined) return result
    result[key] = canonicalize(value[key], path === '$' ? key : `${path}.${key}`)
    return result
  }, {})
}

function describeNonCanonical(value: unknown): string {
  if (typeof value === 'number') return Number.isNaN(value) ? 'NaN' : String(value)
  if (value === undefined) return 'undefined'
  const name = Object.getPrototypeOf(value)?.constructor?.name
  return `non-plain-object(${typeof name === 'string' ? name : typeof value})`
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && Object.getPrototypeOf(value) === Object.prototype
}

function compareByIdentity(key: string): (left: unknown, right: unknown) => number {
  return compareByIdentityKeys([key])
}

function compareByIdentityKeys(keys: readonly string[]): (left: unknown, right: unknown) => number {
  return (left, right) => {
    for (const key of keys) {
      const result = String((left as Record<string, unknown>)[key]).localeCompare(String((right as Record<string, unknown>)[key]))
      if (result !== 0) return result
    }
    return 0
  }
}
