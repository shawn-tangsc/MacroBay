import type { SnapshotTrigger } from '../contracts/analysisEvidence'
import { freezeAsOfForTriggeredItem } from '../freeze/asOf'
import { buildAnalysisSnapshotHash, buildEvidenceFingerprint } from '../freeze/hash'

/**
 * 快照冻结的通用顺序：上一份快照 → 条目/asOf → 上下文 → 事件证据 → 舆情 → 触发物 →
 * 联网取证 → 哈希/指纹/scope。
 *
 * 领域读取与追加步骤由能力注入；平台只拥有顺序、asOf 抬升与最终指纹。
 */
export type SnapshotPreparationContext = Readonly<{
  profileId: string
  asOf: string
  dataCutoff: string
  facts: readonly Readonly<{ domain: string }>[]
  missingDomains: readonly string[]
  caveats: readonly string[]
  evidenceRefs: readonly unknown[]
}>

export type SnapshotPreparationItem = Readonly<{ itemId: string; detectedAt: string }>

export type EvidenceScope<TDomain extends string = string> = Readonly<{
  asOf: string
  dataCutoff: string
  factCount: number
  evidenceRefCount: number
  domains: readonly TDomain[]
}>

export type PreparedSnapshot<
  TContext extends SnapshotPreparationContext,
  TTrigger = SnapshotTrigger
> = Readonly<{
  context: TContext
  trigger?: TTrigger
  snapshotHash: string
  evidenceFingerprint: string
  evidenceScope: EvidenceScope<TContext['facts'][number]['domain']>
}>

export type UnavailableSnapshot = Readonly<{ state: 'unavailable'; errorCode: string }>

export type SnapshotPreparationSteps<
  TContext extends SnapshotPreparationContext,
  TTrigger = SnapshotTrigger,
  TItem extends SnapshotPreparationItem = SnapshotPreparationItem
> = Readonly<{
  listSnapshots: (eventGroupId: string) => readonly Readonly<{ asOf: string }>[]
  readItems: (input: Readonly<{ eventGroupId: string; triggeredItemId?: string }>) => readonly TItem[]
  buildContext: (input: Readonly<{
    eventGroupId: string
    asOf: string
    triggeredEventKeys: ReadonlySet<string>
  }>) => Promise<TContext | UnavailableSnapshot>
  validateContext?: (context: TContext) => UnavailableSnapshot | undefined
  enrichEventEvidence: (context: TContext) => Promise<TContext>
  enrichNewsSentiment: (context: TContext, input: Readonly<{
    previousAsOf: string | undefined
    asOf: string
  }>) => Promise<TContext>
  enrichTriggeredNews: (context: TContext, input: Readonly<{
    triggeredItemId?: string
    asOf: string
    items: readonly TItem[]
  }>) => Promise<Readonly<{ context: TContext; trigger?: TTrigger }>>
  enrichWebEvidence?: (context: TContext) => Promise<TContext>
  logContext?: (context: TContext) => void
}>

export async function prepareSnapshot<
  TContext extends SnapshotPreparationContext,
  TTrigger = SnapshotTrigger,
  TItem extends SnapshotPreparationItem = SnapshotPreparationItem
>(
  steps: SnapshotPreparationSteps<TContext, TTrigger, TItem>,
  input: Readonly<{
    eventGroupId: string
    asOf: string
    triggeredItemId?: string
    triggeredEventKeys?: ReadonlySet<string>
  }>
): Promise<PreparedSnapshot<TContext, TTrigger> | UnavailableSnapshot> {
  const previousSnapshot = steps.listSnapshots(input.eventGroupId).at(-1)
  const items = steps.readItems({
    eventGroupId: input.eventGroupId,
    ...(input.triggeredItemId === undefined ? {} : { triggeredItemId: input.triggeredItemId })
  })
  const asOf = freezeAsOfForTriggeredItem(
    input.asOf,
    items.find(item => item.itemId === input.triggeredItemId)
  )
  const built = await steps.buildContext({
    eventGroupId: input.eventGroupId,
    asOf,
    triggeredEventKeys: input.triggeredEventKeys ?? new Set()
  })
  if (isUnavailableSnapshot(built)) return built
  const available = built as TContext
  steps.logContext?.(available)
  const invalid = steps.validateContext?.(available)
  if (invalid !== undefined) return invalid
  let context = await steps.enrichEventEvidence(available)
  context = await steps.enrichNewsSentiment(context, { previousAsOf: previousSnapshot?.asOf, asOf })
  const triggered = await steps.enrichTriggeredNews(context, {
    ...(input.triggeredItemId === undefined ? {} : { triggeredItemId: input.triggeredItemId }),
    asOf,
    items
  })
  context = triggered.context
  if (steps.enrichWebEvidence !== undefined) context = await steps.enrichWebEvidence(context)
  const snapshotHash = buildAnalysisSnapshotHash({
    profileId: context.profileId,
    asOf: context.asOf,
    dataCutoff: context.dataCutoff,
    facts: context.facts,
    missingDomains: context.missingDomains,
    caveats: context.caveats,
    evidenceRefs: context.evidenceRefs
  })
  const evidenceFingerprint = buildEvidenceFingerprint({
    facts: context.facts,
    evidenceRefs: context.evidenceRefs
  })
  const domains = [...new Set(context.facts.map(fact => fact.domain))].sort()
  return {
    context,
    ...(triggered.trigger === undefined ? {} : { trigger: triggered.trigger }),
    snapshotHash,
    evidenceFingerprint,
    evidenceScope: {
      asOf: context.asOf,
      dataCutoff: context.dataCutoff,
      factCount: context.facts.length,
      evidenceRefCount: context.evidenceRefs.length,
      domains
    }
  }
}

function isUnavailableSnapshot(value: unknown): value is UnavailableSnapshot {
  return typeof value === 'object' && value !== null && 'state' in value &&
    (value as { state?: unknown }).state === 'unavailable'
}
