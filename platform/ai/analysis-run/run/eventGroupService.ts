import type { EventGroup } from '../contracts/analysisOutput'

/**
 * 事件组的分组/合并服务机制：合并窗口、复盘窗口与领域组类型由能力注入；平台不 import 能力/产品。
 */
export type EventGroupPolicy = Readonly<{
  version: string
  mergeWindowMs: number
  reviewWindowMs: number
}>

let configuredPolicy: EventGroupPolicy | undefined

/** 装配处按产品/能力声明注入一次事件组策略；平台不认识具体窗口数值。 */
export function configureEventGroupPolicy(policy: EventGroupPolicy): void {
  configuredPolicy = Object.freeze({ ...policy })
}

export function configuredEventGroupPolicy(): EventGroupPolicy {
  if (configuredPolicy === undefined) throw new Error('analysis-run: event-group-policy-not-configured')
  return configuredPolicy
}

/** 只给测试清场用；生产装配不调用。 */
export function resetEventGroupPolicyForTests(): void {
  configuredPolicy = undefined
}

export type AnalysisChange<TDomain extends string = string, TGroupType extends string = string> = Readonly<{
  changeId: string
  domain: TDomain
  eventRef: string
  subject: string
  severity: 'low' | 'medium' | 'high' | 'critical'
  changedFields: readonly string[]
  previousHash: string | null
  nextHash: string
  observedAt: string
  publishedAt: string | null
  confirmed: boolean
  sourceCount: number
  marketMove15mPct: number | null
  fundingDeltaPctPoints: number | null
  sourceKind: 'official' | 'proxy'
  comparability?: 'comparable' | 'proxy' | 'not-comparable'
  groupType: TGroupType
  countryCode?: string
  periodKey?: string
  macroFamily?: string
}>

export type EventGroupService<TDomain extends string = string, TGroupType extends string = string> = Readonly<{
  shouldMerge: (group: EventGroup<TGroupType>, change: AnalysisChange<TDomain, TGroupType>) => boolean
  create: (change: AnalysisChange<TDomain, TGroupType>, id?: string) => EventGroup<TGroupType>
  addChange: (group: EventGroup<TGroupType> | undefined, change: AnalysisChange<TDomain, TGroupType>) =>
    | { kind: 'new'; group: EventGroup<TGroupType>; previousGroupId: null }
    | { kind: 'merged'; group: EventGroup<TGroupType>; previousGroupId: null }
    | { kind: 'successor'; group: EventGroup<TGroupType>; previousGroupId: string }
}>

export function eventGroupMergeKey<TDomain extends string, TGroupType extends string>(
  change: AnalysisChange<TDomain, TGroupType>,
  policy: EventGroupPolicy
): string {
  const sourceKind = change.sourceKind
  if (change.groupType === 'macro') {
    return [
      'macro',
      sourceKind,
      change.countryCode ?? 'unknown',
      change.periodKey ?? 'unknown',
      change.macroFamily ?? change.subject,
      releaseBucket(change.publishedAt ?? change.observedAt, policy)
    ].join('|')
  }
  return [change.groupType, sourceKind, change.domain, change.subject, releaseBucket(change.observedAt, policy)].join('|')
}

export function createEventGroupService<TDomain extends string, TGroupType extends string>(
  deps: Readonly<{ now: () => string; idFactory: () => string }>,
  policy: EventGroupPolicy
): EventGroupService<TDomain, TGroupType> {
  const shouldMerge = (group: EventGroup<TGroupType>, change: AnalysisChange<TDomain, TGroupType>): boolean => {
    if (group.status === 'closed' || group.status === 'superseded') return false
    if (stableMergeKey(group.mergeKey) !== stableMergeKey(eventGroupMergeKey(change, policy))) return false
    const observedAt = Date.parse(change.observedAt)
    const lastObservedAt = Date.parse(group.lastObservedAt)
    return Number.isFinite(observedAt) && Number.isFinite(lastObservedAt) && observedAt >= lastObservedAt && observedAt - lastObservedAt <= policy.mergeWindowMs
  }

  const create = (change: AnalysisChange<TDomain, TGroupType>, id = deps.idFactory()): EventGroup<TGroupType> => {
    const createdAt = deps.now()
    const firstObservedAt = change.observedAt
    return {
      id, schemaVersion: 1, status: 'open', groupType: change.groupType,
      mergeKey: eventGroupMergeKey(change, policy), firstObservedAt, lastObservedAt: firstObservedAt,
      reviewDeadlineAt: new Date(Date.parse(firstObservedAt) + policy.reviewWindowMs).toISOString(),
      eventRefs: [change.eventRef], triggerCount: 0, reviewCount: 0, currentSummaryId: null,
      supersededByGroupId: null, revision: 1, createdAt, updatedAt: createdAt
    }
  }

  const addChange = (group: EventGroup<TGroupType> | undefined, change: AnalysisChange<TDomain, TGroupType>):
    | { kind: 'new'; group: EventGroup<TGroupType>; previousGroupId: null }
    | { kind: 'merged'; group: EventGroup<TGroupType>; previousGroupId: null }
    | { kind: 'successor'; group: EventGroup<TGroupType>; previousGroupId: string } => {
    if (!group) return { kind: 'new', group: create(change), previousGroupId: null }
    if (group.status === 'closed' || group.status === 'superseded') {
      const successor = create(change)
      return group.status === 'closed'
        ? { kind: 'successor', group: successor, previousGroupId: group.id }
        : { kind: 'new', group: successor, previousGroupId: null }
    }
    if (!shouldMerge(group, change)) {
      return { kind: 'new', group: create(change), previousGroupId: null }
    }
    const updatedAt = deps.now()
    return {
      kind: 'merged', previousGroupId: null,
      group: {
        ...group, status: group.status === 'open' ? 'open' : 'monitoring',
        lastObservedAt: change.observedAt,
        eventRefs: [...new Set([...group.eventRefs, change.eventRef])],
        revision: group.revision + 1, updatedAt
      }
    }
  }

  return { shouldMerge, create, addChange }
}

/** 用装配处注入的策略创建服务（装配入口只配置一次，调用方不再各自带策略）。 */
export function createConfiguredEventGroupService<TDomain extends string, TGroupType extends string>(
  deps: Readonly<{ now: () => string; idFactory: () => string }>
): EventGroupService<TDomain, TGroupType> {
  return createEventGroupService<TDomain, TGroupType>(deps, configuredEventGroupPolicy())
}

export function configuredEventGroupMergeKey<TDomain extends string, TGroupType extends string>(
  change: AnalysisChange<TDomain, TGroupType>
): string {
  return eventGroupMergeKey(change, configuredEventGroupPolicy())
}

function releaseBucket(timestamp: string, policy: EventGroupPolicy): string {
  const milliseconds = Date.parse(timestamp)
  return Number.isFinite(milliseconds)
    ? String(Math.floor(milliseconds / policy.mergeWindowMs))
    : 'invalid'
}

function stableMergeKey(value: string): string {
  const parts = value.split('|')
  const tail = parts.at(-1)
  return parts.length > 1 && tail !== undefined && /^(\d{4}-\d{2}-\d{2}|\d+)$/u.test(tail)
    ? parts.slice(0, -1).join('|')
    : value
}
