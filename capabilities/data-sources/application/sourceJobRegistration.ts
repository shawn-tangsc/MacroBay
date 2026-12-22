/**
 * 「这个源有哪些自动任务、现在有没有排期」的通用投影机制。
 *
 * 能力层不认识具体作业定义 id：每个源拥有的非默认作业（日历 feed、年度作业、自有采集作业）
 * 由拥有它们的包经 `SourceJobOwnership` 注入；默认的通用采集 id 由本模块按源派生。
 * 状态**只认 `listSchedules()` 的实结果**，不从启用开关反推。
 */
import { jobDefinitionIdOf } from '@platform/jobs/contracts/jobIds'

import { sourceCollectJobDefinitionId } from '../contracts/jobIds'
import { LEGACY_JOB_DEFINITION_NAMESPACE } from '@capabilities/shared-contracts'

export type JobAwareSource = Readonly<{
  sourceId: string
  kind: string
  collection: string
}>

/**
 * 源 → 作业定义 id 的归属表（由装配方注入）：
 * - `owned`：显式拥有作业的源（没有通用采集作业）；给了就不再套默认采集 id。
 * - `additional`：在默认采集 id 之外还要认的作业 id。
 */
export type SourceJobOwnership = Readonly<{
  owned: Readonly<Record<string, readonly string[]>>
  additional: Readonly<Record<string, readonly string[]>>
}>

export const EMPTY_SOURCE_JOB_OWNERSHIP: SourceJobOwnership = Object.freeze({
  owned: Object.freeze({}),
  additional: Object.freeze({})
})

/**
 * 迁移期默认归属表（原产品 `application/sourceJobRegistration.ts` 的注入值）：
 * 各源自有的作业定义 id 归拥有它们的包；等各能力 `jobs` 声明生成归属表后由装配注入替换。
 */
export const DEFAULT_SOURCE_JOB_OWNERSHIP: SourceJobOwnership = Object.freeze({
  owned: Object.freeze({
    'deribit-options': Object.freeze([jobDefinitionIdOf(LEGACY_JOB_DEFINITION_NAMESPACE, 'collect-option-skew')]),
    'macro-calendar-narwhal-holidays': Object.freeze([`${jobDefinitionIdOf(LEGACY_JOB_DEFINITION_NAMESPACE, 'refreshNarwhalHolidays')}.automatic`])
  }),
  additional: Object.freeze({
    'macro-calendar-narwhal-economic-data': Object.freeze([
      `${jobDefinitionIdOf(LEGACY_JOB_DEFINITION_NAMESPACE, 'refreshNarwhalCalendarTick')}.automatic`,
      `${jobDefinitionIdOf(LEGACY_JOB_DEFINITION_NAMESPACE, 'refreshNarwhalCalendarSweep')}.automatic`
    ]),
    'macro-calendar-0xrouter-economic-data': Object.freeze([`${jobDefinitionIdOf(LEGACY_JOB_DEFINITION_NAMESPACE, 'refreshMarketCalendar')}.automatic.economic-data`]),
    'macro-calendar-0xrouter-financial-events': Object.freeze([`${jobDefinitionIdOf(LEGACY_JOB_DEFINITION_NAMESPACE, 'refreshMarketCalendar')}.automatic.financial-events`]),
    'macro-calendar-0xrouter-central-bank-activities': Object.freeze([`${jobDefinitionIdOf(LEGACY_JOB_DEFINITION_NAMESPACE, 'refreshMarketCalendar')}.automatic.central-bank-activities`]),
    'macro-calendar-bls': Object.freeze([`${jobDefinitionIdOf(LEGACY_JOB_DEFINITION_NAMESPACE, 'syncBlsScheduleAndValues')}.automatic`])
  })
})

let activeOwnership: SourceJobOwnership = DEFAULT_SOURCE_JOB_OWNERSHIP

export function configureSourceJobOwnership(ownership: SourceJobOwnership | undefined): void {
  activeOwnership = ownership ?? DEFAULT_SOURCE_JOB_OWNERSHIP
}

export function configuredSourceJobOwnership(): SourceJobOwnership {
  return activeOwnership
}

/** Sources whose automatic collection is owned by the job runtime. */
export function needsSourceJob(source: JobAwareSource): boolean {
  return source.collection === 'adapter'
    || source.collection === 'job'
    || source.kind === 'official-calendar'
    || source.kind === 'market-calendar'
}

/**
 * The job definition ids that can own a source. The collect job is the default
 * for polling sources; calendar feeds and product-owned jobs come from the injected ownership.
 */
export function sourceJobIds(
  source: JobAwareSource,
  ownership: SourceJobOwnership = activeOwnership
): readonly string[] {
  const owned = ownership.owned[source.sourceId]
  if (owned !== undefined) return owned
  return [
    sourceCollectJobDefinitionId(source.sourceId),
    ...(ownership.additional[source.sourceId] ?? [])
  ]
}

/**
 * 「这个源现在有没有自动任务」**只认 `listSchedules()`**。
 *
 * 没有兜底：从开关反推状态会让已停掉自动任务的源继续显示「已注册自动任务」。
 */
export function projectJobRegistration(
  sources: readonly JobAwareSource[],
  scheduledDefinitionIds: ReadonlySet<string>,
  ownership: SourceJobOwnership = activeOwnership
): Readonly<Record<string, boolean>> {
  const result: Record<string, boolean> = {}
  for (const source of sources) {
    result[source.sourceId] = sourceJobIds(source, ownership).some((id) => scheduledDefinitionIds.has(id))
  }
  return result
}
