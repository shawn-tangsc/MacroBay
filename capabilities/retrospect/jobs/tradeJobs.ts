/**
 * 午马交易同步/对账/保留期清理任务（B3-3a）：
 * - 任务种类由 manifest 声明，运行期按连接生成定义；
 * - 停用/清凭证/交易同步关闭/手动档 → 该连接无定义（removeSchedule）；另一条连接不受影响；
 * - handler 每次执行先经 service 复查（校验/权限/开关），任一不满足零外部请求；
 * - 不自己起定时器，只走平台 @platform/jobs；OKX 轮询间隔取适配器定义，不标实时推送。
 */
import type { JobHandler, JobRuntime, ScheduledJobDefinition } from '@platform/jobs'
import type { LocalizedText } from '@platform/product-manifest'

import type { ExchangeSlotView } from '../contracts/connectionState'
import {
  RETROSPECT_RETENTION_PRUNE_JOB_ID, RETROSPECT_TRADE_RECONCILE_JOB_ID, RETROSPECT_TRADE_SYNC_JOB_ID
} from '../contracts/jobs'
import type { RetrospectService } from '../application/connectionServiceTypes'
import { appendCollectionLine, collectionTargetOf } from './collectionStreamLine'

type TradeJobService = Pick<RetrospectService, 'getState' | 'syncTrades' | 'pruneSyncRuns'>
type TradeJobRuntime = Pick<JobRuntime, 'registerHandler' | 'setSchedule' | 'removeSchedule'>
type TradeScheduleRuntime = TradeJobRuntime & Partial<Pick<JobRuntime, 'listSchedules'>>

export type TradeJobOptions = Readonly<{
  now?: () => string
}>
const RECONCILE_INTERVAL_MS = 15 * 60 * 1_000
const PRUNE_INTERVAL_MS = 24 * 60 * 60 * 1_000

function scheduleDefinition(input: Readonly<{
  id: string
  handlerId: string
  connectionId?: string
  displayName?: LocalizedText
  intervalMs: number
  audience: 'user' | 'internal'
  concurrencyKey: string
  zh: string
  en: string
}>): ScheduledJobDefinition {
  return {
    id: input.id,
    owner: 'capability',
    capabilityId: 'retrospect',
    handlerId: input.handlerId,
    title: { 'zh-CN': input.zh, 'en-US': input.en },
    ...(input.displayName === undefined ? {} : { titleParams: { exchange: input.displayName } }),
    audience: input.audience,
    trigger: { kind: 'interval', intervalMs: input.intervalMs, anchor: 'lastComplete' },
    payload: input.connectionId === undefined ? {} : { connectionId: input.connectionId },
    concurrencyKey: input.concurrencyKey
  }
}

export function tradeSyncJobDefinition(input: Readonly<{
  connectionId: string; displayName: LocalizedText; intervalMs: number
}>): ScheduledJobDefinition {
  return scheduleDefinition({
    id: `${RETROSPECT_TRADE_SYNC_JOB_ID}:${input.connectionId}`,
    handlerId: RETROSPECT_TRADE_SYNC_JOB_ID,
    connectionId: input.connectionId,
    displayName: input.displayName,
    intervalMs: input.intervalMs,
    audience: 'user',
    concurrencyKey: `retrospect:${input.connectionId}:trade-sync`,
    zh: '午马 · {exchange} 交易同步',
    en: 'Horse · {exchange} trade sync'
  })
}

export function tradeReconcileJobDefinition(input: Readonly<{
  connectionId: string; displayName: LocalizedText
}>): ScheduledJobDefinition {
  return scheduleDefinition({
    id: `${RETROSPECT_TRADE_RECONCILE_JOB_ID}:${input.connectionId}`,
    handlerId: RETROSPECT_TRADE_RECONCILE_JOB_ID,
    connectionId: input.connectionId,
    displayName: input.displayName,
    intervalMs: RECONCILE_INTERVAL_MS,
    audience: 'user',
    concurrencyKey: `retrospect:${input.connectionId}:trade-reconcile`,
    zh: '午马 · {exchange} 交易对账',
    en: 'Horse · {exchange} trade reconcile'
  })
}

export function retentionPruneJobDefinition(): ScheduledJobDefinition {
  return scheduleDefinition({
    id: RETROSPECT_RETENTION_PRUNE_JOB_ID,
    handlerId: RETROSPECT_RETENTION_PRUNE_JOB_ID,
    intervalMs: PRUNE_INTERVAL_MS,
    audience: 'internal',
    concurrencyKey: 'retrospect:retention-prune',
    zh: '午马 · 保留期清理',
    en: 'Horse · Retention prune'
  })
}

/** 由当前连接状态得出应有的交易任务：停用/无凭据/交易同步关/手动档不出现。 */
export function desiredTradeSchedules(slots: readonly ExchangeSlotView[]): readonly ScheduledJobDefinition[] {
  const definitions: ScheduledJobDefinition[] = [retentionPruneJobDefinition()]
  for (const slot of slots) {
    if (slot.connectionId === null || !slot.hasCredentials || !slot.enabled) continue
    if (!slot.tradeSyncEnabled || slot.effectivePolicy === 'manual') continue
    definitions.push(tradeSyncJobDefinition({
      connectionId: slot.connectionId,
      displayName: slot.displayName,
      // 用户 2026-12-24 定：交易同步非手动档统一 1 分钟一次。
      intervalMs: 60_000
    }))
    // §3.5：均衡档只在启动/启用首轮覆盖，不排周期对账；只有实时档约 15 分钟对账。
    if (slot.effectivePolicy === 'realtime') {
      definitions.push(tradeReconcileJobDefinition({
        connectionId: slot.connectionId,
        displayName: slot.displayName
      }))
    }
  }
  return Object.freeze(definitions)
}

function syncSchedules(runtime: TradeScheduleRuntime, slots: readonly ExchangeSlotView[]): void {
  const desired = desiredTradeSchedules(slots)
  const desiredIds = new Set(desired.map((definition) => definition.id))
  for (const definition of desired) runtime.setSchedule(definition)
  const ownedPrefixes = [
    `${RETROSPECT_TRADE_SYNC_JOB_ID}:`, `${RETROSPECT_TRADE_RECONCILE_JOB_ID}:`, `${RETROSPECT_RETENTION_PRUNE_JOB_ID}`
  ]
  const knownIds = new Set<string>()
  for (const slot of slots) {
    if (slot.connectionId === null) continue
    knownIds.add(`${RETROSPECT_TRADE_SYNC_JOB_ID}:${slot.connectionId}`)
    knownIds.add(`${RETROSPECT_TRADE_RECONCILE_JOB_ID}:${slot.connectionId}`)
  }
  knownIds.add(RETROSPECT_RETENTION_PRUNE_JOB_ID)
  if (typeof runtime.listSchedules === 'function') {
    for (const definition of runtime.listSchedules()) {
      if (ownedPrefixes.some((prefix) => definition.id.startsWith(prefix))) knownIds.add(definition.id)
    }
  }
  for (const id of knownIds) {
    if (!desiredIds.has(id)) runtime.removeSchedule(id)
  }
}

const SKIPPED_CODES = new Set(['not-enabled', 'connection-not-found', 'exchange-not-implemented', 'sync-in-progress'])

export function registerRetrospectTradeJobs(
  service: TradeJobService,
  runtime: TradeJobRuntime,
  _options: TradeJobOptions = {}
): void {
  const makeSyncHandler = (handlerId: string): JobHandler => async (payload, context) => {
    const action = handlerId === RETROSPECT_TRADE_SYNC_JOB_ID ? 'tradeSync' : 'tradeReconcile'
    const connectionId = typeof payload === 'object' && payload !== null
      && typeof (payload as { connectionId?: unknown }).connectionId === 'string'
      ? (payload as { connectionId: string }).connectionId
      : undefined
    if (connectionId === undefined) {
      appendCollectionLine({ action, outcome: 'skipped', reasonCode: 'invalid-payload' })
      await context.log({
        level: 'warn',
        message: `${handlerId} result=skipped connectionId=unknown reason=invalid-payload`
      })
      await context.result?.({
        counts: { total: 1, succeeded: 0, failed: 0, skipped: 1 },
        reasonCode: 'retrospect.trade.invalid-payload'
      })
      return
    }
    let outcome
    try {
      outcome = service.syncTrades === undefined
        ? { ok: false as const, errorCode: 'not-enabled' as const }
        : await service.syncTrades(connectionId, 'incremental')
    } catch {
      outcome = { ok: false as const, errorCode: 'source-unreadable' as const }
    }
    const skippedSymbols = outcome.skippedSymbols ?? []
    const skippedSuffix = skippedSymbols.length === 0
      ? ''
      : ` skipped=${skippedSymbols.length} skippedSymbols=${skippedSymbols
        .map((item) => `${item.marketKind}:${item.symbol}:${item.reason}`).join(',')}`
    if (outcome.ok) {
      appendCollectionLine({
        action, target: await collectionTargetOf(service, connectionId), outcome: 'done'
      })
      await context.log({
        level: 'info',
        message: `${handlerId} result=succeeded connectionId=${connectionId}${skippedSuffix}`
      })
      await context.result?.({ counts: { total: 1, succeeded: 1, failed: 0, skipped: 0 } })
      return
    }
    const reasonCode = `retrospect.trade.${outcome.errorCode}`
    const skipped = SKIPPED_CODES.has(outcome.errorCode)
    const failure = outcome.failure
    const failureSuffix = failure === undefined ? ''
      : ` endpoint=${failure.endpointId}${failure.symbol === null ? '' : ` symbol=${failure.symbol}`}${failure.exchangeCode === null ? '' : ` exchangeCode=${failure.exchangeCode}`}`
    appendCollectionLine({
      action, target: await collectionTargetOf(service, connectionId),
      outcome: skipped ? 'skipped' : 'failed', reasonCode: outcome.errorCode
    })
    await context.log({
      level: skipped ? 'info' : 'warn',
      message: `${handlerId} result=${skipped ? 'skipped' : 'failed'} connectionId=${connectionId} reason=${outcome.errorCode}${failureSuffix}${skippedSuffix}`
    })
    await context.result?.(skipped
      ? { counts: { total: 1, succeeded: 0, failed: 0, skipped: 1 }, reasonCode }
      : { counts: { total: 1, succeeded: 0, failed: 1, skipped: 0 }, reasonCode, reasons: { [reasonCode]: 1 } })
  }

  runtime.registerHandler(RETROSPECT_TRADE_SYNC_JOB_ID, makeSyncHandler(RETROSPECT_TRADE_SYNC_JOB_ID))
  runtime.registerHandler(RETROSPECT_TRADE_RECONCILE_JOB_ID, makeSyncHandler(RETROSPECT_TRADE_RECONCILE_JOB_ID))

  const pruneHandler: JobHandler = async (_payload, context) => {
    let deleted = 0
    try {
      deleted = service.pruneSyncRuns === undefined ? 0 : await service.pruneSyncRuns()
    } catch {
      appendCollectionLine({ action: 'retentionPrune', outcome: 'failed', reasonCode: 'prune-failed' })
      await context.log({
        level: 'warn', message: 'retrospect.retention-prune result=failed reason=prune-failed'
      })
      await context.result?.({
        counts: { total: 1, succeeded: 0, failed: 1, skipped: 0 },
        reasonCode: 'retrospect.retention.failed'
      })
      return
    }
    appendCollectionLine({ action: 'retentionPrune', outcome: 'done', pruned: deleted })
    await context.log({
      level: 'info', message: `retrospect.retention-prune result=succeeded pruned=${deleted}`
    })
    await context.result?.({ counts: { total: 1, succeeded: 1, failed: 0, skipped: 0 } })
  }
  runtime.registerHandler(RETROSPECT_RETENTION_PRUNE_JOB_ID, pruneHandler)
}

export async function syncRetrospectTradeSchedules(
  service: Pick<TradeJobService, 'getState'>,
  runtime: TradeScheduleRuntime
): Promise<void> {
  const state = await service.getState()
  syncSchedules(runtime, state.slots)
}

export async function buildRetrospectTradeJobDefinitions(
  service: TradeJobService,
  runtime: TradeScheduleRuntime,
  options: TradeJobOptions = {}
): Promise<readonly ScheduledJobDefinition[]> {
  registerRetrospectTradeJobs(service, runtime, options)
  const state = await service.getState()
  syncSchedules(runtime, state.slots)
  return desiredTradeSchedules(state.slots)
}
