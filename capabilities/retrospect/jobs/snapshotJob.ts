/**
 * 午马账户快照任务（B2-C，技术设计 §3.5 / §6 / §9.1）：
 * - manifest 只声明任务种类 `retrospect.snapshot-refresh`；运行期按每条连接生成定义
 *   （id `retrospect.snapshot-refresh:<connectionId>`，`concurrencyKey` 按连接隔离，两条连接可并行）；
 * - 连接停用/清除凭据/有效策略为手动 → 该连接无定义（是 removeSchedule，不是 handler 早退）；
 * - handler 每次执行先经 service 复查 enabled/凭据/implemented；任一不满足零外部请求；
 * - 不自己起定时器，只走平台 `@platform/jobs`。
 */
import type { JobHandler, JobRuntime, ScheduledJobDefinition } from '@platform/jobs'
import type { LocalizedText } from '@platform/product-manifest'

import type { ExchangeSlotView } from '../contracts/connectionState'
import { RETROSPECT_SNAPSHOT_JOB_ID } from '../contracts/jobs'
import { SNAPSHOT_REFRESH_INTERVAL_MS } from '../domain/freshness'
import { appendCollectionLine, collectionTargetOf } from './collectionStreamLine'

type SnapshotRefreshOutcome =
  | Readonly<{ ok: true }>
  | Readonly<{ ok: false; errorCode: string }>

type SnapshotJobService = Readonly<{
  getState: () => Promise<Readonly<{ slots: readonly ExchangeSlotView[] }>>
  refreshSnapshot: (input: Readonly<{ connectionId: string }>) => Promise<SnapshotRefreshOutcome>
}>
type SnapshotJobRuntime = Pick<JobRuntime, 'registerHandler' | 'setSchedule' | 'removeSchedule'>
type SnapshotScheduleRuntime = SnapshotJobRuntime & Partial<Pick<JobRuntime, 'listSchedules'>>

export type SnapshotJobOptions = Readonly<{
  now?: () => string
}>

export function snapshotJobDefinition(input: Readonly<{
  connectionId: string
  displayName: LocalizedText
  intervalMs: number
}>): ScheduledJobDefinition {
  return {
    id: `${RETROSPECT_SNAPSHOT_JOB_ID}:${input.connectionId}`,
    owner: 'capability',
    capabilityId: 'retrospect',
    handlerId: RETROSPECT_SNAPSHOT_JOB_ID,
    title: {
      'zh-CN': '午马 · {exchange} 账户快照',
      'en-US': 'Horse · {exchange} account snapshot'
    },
    titleParams: { exchange: input.displayName },
    audience: 'user',
    trigger: { kind: 'interval', intervalMs: input.intervalMs, anchor: 'lastComplete' },
    payload: { connectionId: input.connectionId },
    concurrencyKey: `retrospect:${input.connectionId}:snapshot`
  }
}

/** 由当前连接状态得出应有的快照任务定义：手动档/停用/无凭据/未实现连接不出现。 */
export function desiredSnapshotSchedules(slots: readonly ExchangeSlotView[]): readonly ScheduledJobDefinition[] {
  const definitions: ScheduledJobDefinition[] = []
  for (const slot of slots) {
    if (slot.connectionId === null || !slot.hasCredentials || !slot.enabled) continue
    const intervalMs = SNAPSHOT_REFRESH_INTERVAL_MS[slot.effectivePolicy]
    if (intervalMs === null) continue
    definitions.push(snapshotJobDefinition({
      connectionId: slot.connectionId,
      displayName: slot.displayName,
      intervalMs
    }))
  }
  return Object.freeze(definitions)
}

function syncSchedules(runtime: SnapshotScheduleRuntime, slots: readonly ExchangeSlotView[]): void {
  const desired = desiredSnapshotSchedules(slots)
  const desiredIds = new Set(desired.map((definition) => definition.id))
  for (const definition of desired) runtime.setSchedule(definition)
  const knownIds = new Set<string>(slots.flatMap((slot) =>
    slot.connectionId === null ? [] : [`${RETROSPECT_SNAPSHOT_JOB_ID}:${slot.connectionId}`]))
  if (typeof runtime.listSchedules === 'function') {
    for (const definition of runtime.listSchedules()) {
      if (definition.id.startsWith(`${RETROSPECT_SNAPSHOT_JOB_ID}:`)) knownIds.add(definition.id)
    }
  }
  for (const id of knownIds) {
    if (!desiredIds.has(id)) runtime.removeSchedule(id)
  }
}

export function registerRetrospectSnapshotHandler(
  service: SnapshotJobService,
  runtime: SnapshotJobRuntime,
  _options: SnapshotJobOptions = {}
): void {
  const handler: JobHandler = async (payload, context) => {
    const connectionId = typeof payload === 'object' && payload !== null
      && typeof (payload as { connectionId?: unknown }).connectionId === 'string'
      ? (payload as { connectionId: string }).connectionId
      : undefined
    if (connectionId === undefined) {
      appendCollectionLine({ action: 'snapshot', outcome: 'skipped', reasonCode: 'invalid-payload' })
      await context.log({
        level: 'warn',
        message: 'retrospect.snapshot result=skipped connectionId=unknown reason=invalid-payload'
      })
      await context.result?.({
        counts: { total: 1, succeeded: 0, failed: 0, skipped: 1 },
        reasonCode: 'retrospect.snapshot.invalid-payload'
      })
      return
    }
    let result: SnapshotRefreshOutcome
    try {
      result = await service.refreshSnapshot({ connectionId })
    } catch {
      result = { ok: false, errorCode: 'source-unreadable' }
    }
    if (result.ok) {
      appendCollectionLine({
        action: 'snapshot', target: await collectionTargetOf(service, connectionId), outcome: 'done'
      })
      await context.log({
        level: 'info',
        message: `retrospect.snapshot result=succeeded connectionId=${connectionId}`
      })
      await context.result?.({ counts: { total: 1, succeeded: 1, failed: 0, skipped: 0 } })
      return
    }
    const reasonCode = `retrospect.snapshot.${result.errorCode}`
    const skipped = result.errorCode === 'not-enabled'
      || result.errorCode === 'connection-not-found'
      || result.errorCode === 'exchange-not-implemented'
    appendCollectionLine({
      action: 'snapshot', target: await collectionTargetOf(service, connectionId),
      outcome: skipped ? 'skipped' : 'failed', reasonCode: result.errorCode
    })
    await context.log({
      level: skipped ? 'info' : 'warn',
      message: `retrospect.snapshot result=${skipped ? 'skipped' : 'failed'} connectionId=${connectionId} reason=${result.errorCode}`
    })
    await context.result?.(skipped
      ? { counts: { total: 1, succeeded: 0, failed: 0, skipped: 1 }, reasonCode }
      : { counts: { total: 1, succeeded: 0, failed: 1, skipped: 0 }, reasonCode, reasons: { [reasonCode]: 1 } })
  }
  runtime.registerHandler(RETROSPECT_SNAPSHOT_JOB_ID, handler)
}

/** 配置变更后重新同步快照任务注册态（停用/手动档/清除凭据 → 注销该连接）。 */
export async function syncRetrospectSnapshotSchedules(
  service: Pick<SnapshotJobService, 'getState'>,
  runtime: SnapshotScheduleRuntime
): Promise<void> {
  const state = await service.getState()
  syncSchedules(runtime, state.slots)
}

/** §9.1：注册 handler 并按当前连接状态建立定义；返回当前定义。 */
export async function buildRetrospectJobDefinitions(
  service: SnapshotJobService,
  runtime: SnapshotScheduleRuntime,
  options: SnapshotJobOptions = {}
): Promise<readonly ScheduledJobDefinition[]> {
  registerRetrospectSnapshotHandler(service, runtime, options)
  const state = await service.getState()
  syncSchedules(runtime, state.slots)
  return desiredSnapshotSchedules(state.slots)
}
