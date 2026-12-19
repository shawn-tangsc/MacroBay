import type { AnalysisComparability, AnalysisFreshness } from './analysisOutput'

/**
 * 分析读到的证据：事实、证据引用、来源健康、以及它们相对上一次快照的变化。
 *
 * `TDomain` / `TProfileId` / `TPolicyVersion` 由能力公开类型收窄；平台默认字符串，不认识任何域。
 */
export type AgentFact<TDomain extends string = string> = Readonly<{
  factId: string
  domain: TDomain
  subject: string
  subjectLabel?: string
  metric: string
  value: string | number | null
  unit: string | null
  sourceId: string
  sourceLabel: string
  observedAt: string | null
  asOf: string
  freshness: AnalysisFreshness
  confidence?: number
  comparability: AnalysisComparability
  evidenceRefId: string | null
  sourceUrl?: string
}>

export type AgentEvidenceRef = Readonly<{
  evidenceRefId: string
  sourceId: string
  sourceLabel: string
  itemId: string | null
  occurredAt: string | null
  publishedAt: string | null
  detectedAt: string | null
  computedAt: string | null
  visibleAt: string
  excerptHash: string
  sourceUrl?: string
}>

export type SourceHealthFlag = Readonly<{
  sourceId: string
  status: 'healthy' | 'degraded' | 'failed' | 'paused'
  asOf: string
}>

export type SnapshotFactChange<TDomain extends string = string> = Readonly<{
  factId: string
  domain: TDomain
  metric: string
  subject?: string
  subjectLabel?: string
  unit?: string | null
  sourceLabel?: string
  kind: 'added' | 'removed' | 'changed'
  previousValue?: string | number | null
  value?: string | number | null
}>

export type SnapshotChange<TDomain extends string = string> = Readonly<{
  /** 1 for the first snapshot of an event group, then the predecessor's sequence + 1. */
  sequence: number
  previousSnapshotHash: string | null
  facts: readonly SnapshotFactChange<TDomain>[]
  missingDomainsAdded: readonly TDomain[]
  missingDomainsRemoved: readonly TDomain[]
  caveatsAdded: readonly string[]
  caveatsRemoved: readonly string[]
  evidenceRefsAdded: readonly string[]
  evidenceRefsRemoved: readonly string[]
}>

/** 这次运行被哪条外部条目发起；`source` 由能力的公开类型收窄。 */
export type SnapshotTrigger<TSource extends string = string> = Readonly<{
  source: TSource
  itemId: string
  factId: string
  evidenceRefId: string
}>

export type EvidenceSnapshot<
  TDomain extends string = string,
  TProfileId extends string = string,
  TPolicyVersion extends string = string,
  TTriggerSource extends string = string
> = Readonly<{
  id: string
  schemaVersion: 1 | 2 | 3
  eventGroupId: string
  asOf: string
  dataCutoff: string
  snapshotHash: string
  profileId: TProfileId
  facts: readonly AgentFact<TDomain>[]
  missingDomains: readonly TDomain[]
  caveats: readonly string[]
  evidenceRefs: readonly AgentEvidenceRef[]
  sourceHealth: readonly SourceHealthFlag[]
  change?: SnapshotChange<TDomain>
  trigger?: SnapshotTrigger<TTriggerSource>
  createdAt: string
  policyVersion: TPolicyVersion
}>
