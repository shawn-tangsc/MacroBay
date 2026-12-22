import type { AgentEvidenceRef, AgentFact, EvidenceSnapshot, SnapshotTrigger, SourceHealthFlag } from '../contracts/analysisEvidence'
import { buildAnalysisSnapshotHash } from './hash'
import { computeSnapshotChange } from './snapshotChange'

/**
 * 冻结一份证据快照。
 *
 * 平台只拥有排序、变更记录、哈希与深冻结；域、数据访问 profile、策略版本与触发来源
 * 都由调用方的公开类型收窄并显式传入。平台不认识任何域或产品策略名。
 */
export type EvidenceSnapshotFreezeContext<
  TDomain extends string = string,
  TProfileId extends string = string
> = Readonly<{
  state: 'available'
  eventGroupId: string
  asOf: string
  dataCutoff: string
  profileId: TProfileId
  facts: readonly AgentFact<TDomain>[]
  missingDomains: readonly TDomain[]
  caveats: readonly string[]
  evidenceRefs: readonly AgentEvidenceRef[]
  sourceHealth: readonly SourceHealthFlag[]
}>

export type EvidenceSnapshotService<
  TDomain extends string = string,
  TProfileId extends string = string,
  TPolicyVersion extends string = string,
  TTriggerSource extends string = string
> = Readonly<{
  freeze: (input: Readonly<{
    eventGroupId: string
    context: EvidenceSnapshotFreezeContext<TDomain, TProfileId>
    /** The predecessor in the same event group, used for the frozen change record. */
    previous?: Pick<EvidenceSnapshot<TDomain, TProfileId, TPolicyVersion, TTriggerSource>, 'snapshotHash' | 'change' | 'facts' | 'missingDomains' | 'caveats' | 'evidenceRefs'>
    /**
     * 触发指针：这次运行被哪条外部条目发起。只有条目触发才给；它不进 `snapshotHash`
     * （指纹是证据的指纹，指针是「为什么跑」），也不进变化记录。
     */
    trigger?: SnapshotTrigger<TTriggerSource>
  }>) => EvidenceSnapshot<TDomain, TProfileId, TPolicyVersion, TTriggerSource>
}>

export function createEvidenceSnapshotService<
  TDomain extends string = string,
  TProfileId extends string = string,
  TPolicyVersion extends string = string,
  TTriggerSource extends string = string
>(deps: Readonly<{
  now: () => string
  idFactory: () => string
  schemaVersion: EvidenceSnapshot['schemaVersion']
  policyVersion: TPolicyVersion
}>): EvidenceSnapshotService<TDomain, TProfileId, TPolicyVersion, TTriggerSource> {
  const freeze: EvidenceSnapshotService<TDomain, TProfileId, TPolicyVersion, TTriggerSource>['freeze'] = (input) => {
    if (input.context.state !== 'available' || input.context.eventGroupId !== input.eventGroupId) throw new Error('analysis-snapshot-input-invalid')
    const facts = input.context.facts.map(fact => ({ ...fact })).sort((left, right) => left.domain.localeCompare(right.domain) || left.factId.localeCompare(right.factId))
    const missingDomains = [...input.context.missingDomains].sort()
    const caveats = [...input.context.caveats].sort()
    const evidenceRefs = input.context.evidenceRefs.map(ref => ({ ...ref })).sort((left, right) => left.evidenceRefId.localeCompare(right.evidenceRefId))
    // The change record is written for auditability but kept out of `snapshotHash`
    // (see `buildAnalysisSnapshotHash`), so persisted snapshots stay valid.
    const change = computeSnapshotChange({ current: { facts, missingDomains, caveats, evidenceRefs }, ...(input.previous ? { previous: input.previous } : {}) })
    const snapshotHash = buildAnalysisSnapshotHash({ profileId: input.context.profileId, asOf: input.context.asOf, dataCutoff: input.context.dataCutoff, facts, missingDomains, caveats, evidenceRefs })
    return deepFreeze({
      id: deps.idFactory(), schemaVersion: deps.schemaVersion, eventGroupId: input.eventGroupId, asOf: input.context.asOf,
      dataCutoff: input.context.dataCutoff, snapshotHash, profileId: input.context.profileId, facts,
      missingDomains, caveats, evidenceRefs, sourceHealth: input.context.sourceHealth.map(item => ({ ...item })),
      change, ...(input.trigger ? { trigger: input.trigger } : {}), createdAt: deps.now(), policyVersion: deps.policyVersion
    })
  }
  return { freeze }
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value)
    for (const child of Object.values(value as Record<string, unknown>)) deepFreeze(child)
  }
  return value
}
