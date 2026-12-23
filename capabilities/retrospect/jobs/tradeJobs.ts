/**
 * 午马交易同步/对账/保留期清理任务（B3-3a）：
 * - 任务种类由 manifest 声明，运行期按连接生成定义；
 * - 停用/清凭证/交易同步关闭/手动档 → 该连接无定义（removeSchedule）；另一条连接不受影响；
 * - handler 每次执行先经 service 复查（校验/权限/开关），任一不满足零外部请求；
 * - 不自己起定时器，只走平台 @platform/jobs；OKX 轮询间隔取适配器定义，不标实时推送。
 */
import type { JobHandler, JobRuntime, ScheduledJobDefinition } from '@platform/jobs'
import type { LocalizedText } from '@platform/product-manifest'
import type { WorkRecordInput } from '@platform/agent-hall'

import type { ExchangeSlotView } from '../contracts/connectionState'
import {
  RETROSPECT_RETENTION_PRUNE_JOB_ID, RETROSPECT_TRADE_RECONCILE_JOB_ID, RETROSPECT_TRADE_SYNC_JOB_ID
} from '../contracts/jobs'
import { implementedExchanges } from '../domain/exchangeCatalog'
import { exchangeCatalog } from '../sources/exchanges/catalog'
import type { RetrospectService } from '../application/connectionServiceTypes'

type TradeJobService = Pick<RetrospectService, 'getState' | 'syncTrades' | 'pruneSyncRuns'>
type TradeJobRuntime = Pick<JobRuntime, 'registerHandler' | 'setSchedule' | 'removeSchedule'>
type TradeScheduleRuntime = TradeJobRuntime & Partial<Pick<JobRuntime, 'listSchedules'>>

export type TradeJobOptions = Readonly<{
  record?: (input: WorkRecordInput) => void
  now?: () => string
}>

const TRADE_WORK_TITLE_KEY = 'pages.intelligence.portal.dashboard.workLog.title.horse.ledger'
const RECONCILE_INTERVAL_MS = 15 * 60 * 1_000
const PRUNE_INTERVAL_MS = 24 * 60 * 60 * 1_000

function pollIntervalOf(exchangeId: string): number | null {
  const entry = implementedExchanges(exchangeCatalog).find((item) => item.exchangeId === exchangeId)
  return entry?.definition.sync.pollIntervalMs ?? null
}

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
    const pollInterval = slot.effectivePolicy === 'realtime' ? pollIntervalOf(slot.exchangeId) : null
    definitions.push(tradeSyncJobDefinition({
      connectionId: slot.connectionId,
      displayName: slot.displayName,
      intervalMs: pollInterval ?? 60_000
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
  options: TradeJobOptions = {}
): void {
  const now = options.now ?? (() => new Date().toISOString())
  const writeWork = (input: WorkRecordInput): void => {
    if (options.record === undefined) return
    try {
      options.record(input)
    } catch {
      // 工作记录写失败不拦同步本身。
    }
  }

  const makeSyncHandler = (handlerId: string): JobHandler => async (payload, context) => {
    const workKey = `horse:ledger:${context.jobRunId}`
    const startedAt = now()
    const connectionId = typeof payload === 'object' && payload !== null
      && typeof (payload as { connectionId?: unknown }).connectionId === 'string'
      ? (payload as { connectionId: string }).connectionId
      : undefined
    if (connectionId === undefined) {
      writeWork({
        workKey, actorId: 'zodiac-horse', event: 'start', occurredAt: startedAt,
        titleKey: TRADE_WORK_TITLE_KEY, detailRef: { run: 'invalid-payload' },
        payload: { ledgerStatus: 'running', reasons: [] }
      })
      writeWork({
        workKey, actorId: 'zodiac-horse', event: 'stop', occurredAt: now(),
        titleKey: TRADE_WORK_TITLE_KEY, detailRef: { run: 'invalid-payload' },
        terminal: 'skipped', payload: { ledgerStatus: 'skipped', reasons: [] }
      })
      await context.log({ level: 'warn', message: `${handlerId} missing connectionId; skipped` })
      await context.result?.({
        counts: { total: 1, succeeded: 0, failed: 0, skipped: 1 },
        reasonCode: 'retrospect.trade.invalid-payload'
      })
      return
    }
    writeWork({
      workKey, actorId: 'zodiac-horse', event: 'start', occurredAt: startedAt,
      titleKey: TRADE_WORK_TITLE_KEY, detailRef: { run: connectionId },
      payload: { connection: { connectionId }, ledgerStatus: 'running', reasons: [] }
    })
    let outcome
    try {
      outcome = service.syncTrades === undefined
        ? { ok: false as const, errorCode: 'not-enabled' as const }
        : await service.syncTrades(connectionId, 'incremental')
    } catch {
      outcome = { ok: false as const, errorCode: 'source-unreadable' as const }
    }
    if (outcome.ok) {
      writeWork({
        workKey, actorId: 'zodiac-horse', event: 'finish', occurredAt: now(),
        titleKey: TRADE_WORK_TITLE_KEY, detailRef: { run: connectionId },
        payload: { connection: { connectionId }, ledgerStatus: 'succeeded', reasons: [] }
      })
      await context.log({ level: 'info', message: `trades synced: ${connectionId}` })
      await context.result?.({ counts: { total: 1, succeeded: 1, failed: 0, skipped: 0 } })
      return
    }
    const reasonCode = `retrospect.trade.${outcome.errorCode}`
    const skipped = SKIPPED_CODES.has(outcome.errorCode)
    writeWork({
      workKey, actorId: 'zodiac-horse', event: skipped ? 'stop' : 'fail', occurredAt: now(),
      titleKey: TRADE_WORK_TITLE_KEY, detailRef: { run: connectionId },
      ...(skipped ? { terminal: 'skipped' as const } : {}),
      payload: {
        connection: { connectionId },
        ledgerStatus: skipped ? 'skipped' : 'failed',
        reasons: [outcome.errorCode]
      }
    })
    await context.log({ level: 'warn', message: `trade sync not completed: ${outcome.errorCode}` })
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
      await context.log({ level: 'warn', message: 'retention prune failed' })
      await context.result?.({
        counts: { total: 1, succeeded: 0, failed: 1, skipped: 0 },
        reasonCode: 'retrospect.retention.failed'
      })
      return
    }
    await context.log({ level: 'info', message: `sync_runs pruned: ${deleted}` })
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
