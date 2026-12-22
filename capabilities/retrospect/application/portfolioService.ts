/**
 * 持仓读口与账户快照同步（B2-3，技术设计 §5 / §9.2）：
 * - `getPortfolioSnapshot`：只读 getState + 最新快照，聚合/合计一次算完；可按 connectionId 只看单连接；
 * - `refreshSnapshot`：手动刷新与快照任务共用同一函数；先复查 enabled/凭据/元数据缓存；
 *   取数失败不用 0 覆盖上次成功快照（保留旧快照 + health.lastError），从未成功则保持不可用。
 */
import { join } from 'node:path'

import type { ExchangeCatalogEntry } from '../contracts/exchangeCatalog'
import type { RetrospectCommandErrorCode, RetrospectStateView } from '../contracts/connectionState'
import type { PortfolioSnapshotView } from '../contracts/portfolioSnapshot'
import type { ReasonCode } from '../contracts/states'
import { exchangeCatalog } from '../sources/exchanges/catalog'
import { pendingExchanges, resolveWriteTarget } from '../domain/exchangeCatalog'
import { aggregatePortfolio } from '../domain/portfolioAggregation'
import type { createCredentialStore } from './credentialStore'
import type { createConnectionStore } from './connectionStore'
import { emptyConnectionHealth, type ConnectionHealthRecord, type createHealthStore } from './healthStore'
import { createInstrumentMetadataStore } from './instrumentMetadataStore'
import { loadExchangeInstruments } from './instrumentMetadataService'
import { createPortfolioSnapshotStore } from './portfolioSnapshotStore'
import { fetchAccountSnapshot } from './snapshotFetch'

export type SnapshotSyncOutcome =
  | Readonly<{ ok: true }>
  | Readonly<{ ok: false; errorCode: RetrospectCommandErrorCode }>

export type PortfolioService = Readonly<{
  getPortfolioSnapshot: (input?: Readonly<{ connectionId?: string }>) => Promise<PortfolioSnapshotView>
  refreshSnapshot: (connectionId: string) => Promise<SnapshotSyncOutcome>
}>

export type PortfolioServiceDeps = Readonly<{
  dataDir: string
  catalog?: readonly ExchangeCatalogEntry[]
  now: () => string
  fetchImpl: typeof fetch
  log?: (level: 'info' | 'warn' | 'error', event: string, fields?: Readonly<Record<string, unknown>>) => void
  connectionStore: ReturnType<typeof createConnectionStore>
  healthStore: ReturnType<typeof createHealthStore>
  credentialStore: ReturnType<typeof createCredentialStore>
  readState: () => Promise<RetrospectStateView>
}>

export function createPortfolioService(deps: PortfolioServiceDeps): PortfolioService {
  const catalog = deps.catalog ?? exchangeCatalog
  const databasePath = join(deps.dataDir, 'retrospect.sqlite')
  const snapshotStore = createPortfolioSnapshotStore(databasePath)
  const instrumentStore = createInstrumentMetadataStore(databasePath)
  const inFlight = new Map<string, Promise<SnapshotSyncOutcome>>()

  const writeHealth = async (
    connectionId: string,
    mutate: (previous: ConnectionHealthRecord | undefined) => ConnectionHealthRecord
  ): Promise<void> => {
    const healthDocument = await deps.healthStore.read()
    const previous = healthDocument.connections[connectionId]
    const next = mutate(previous)
    const connections: Record<string, ConnectionHealthRecord> = { ...healthDocument.connections, [connectionId]: next }
    await deps.healthStore.write({ schemaVersion: 1, connections: Object.freeze(connections) })
  }

  const doRefresh = async (connectionId: string): Promise<SnapshotSyncOutcome> => {
    const document = await deps.connectionStore.read()
    const record = document.connections.find((connection) => connection.connectionId === connectionId)
    if (record === undefined) return { ok: false, errorCode: 'connection-not-found' }
    const resolved = resolveWriteTarget(catalog, record.exchangeId)
    if (!resolved.ok) return { ok: false, errorCode: resolved.errorCode }
    if (!record.enabled) return { ok: false, errorCode: 'not-enabled' }
    const definition = resolved.entry.definition
    const read = await deps.credentialStore.readFields(record.connectionId, definition)
    if (!read.ok) return { ok: false, errorCode: read.errorCode }
    const checkedAt = deps.now()
    const requestMs = Number.isFinite(Date.parse(checkedAt)) ? Date.parse(checkedAt) : Date.now()
    const emptyHealth = emptyConnectionHealth(record.exchangeId, definition.permissionChecks.map((check) => check.id))
    try {
      const metadata = await loadExchangeInstruments({
        definition,
        credentials: read.fields,
        fetchImpl: deps.fetchImpl,
        now: deps.now,
        store: instrumentStore
      })
      const snapshot = await fetchAccountSnapshot({
        definition,
        connectionId,
        credentials: read.fields,
        fetchImpl: deps.fetchImpl,
        now: deps.now,
        instruments: metadata.instruments,
        metadataMissing: metadata.stale,
        snapshotId: `${record.exchangeId}:${connectionId}:${checkedAt}`
      })
      if (snapshot.status === 'unavailable') {
        const errorCode = snapshot.missingReasons.find((reason) => reason !== 'wallet-unavailable')
          ?? snapshot.missingReasons[0]
          ?? 'source-unreadable'
        await writeHealth(connectionId, (previous) => Object.freeze({
          ...(previous ?? emptyHealth),
          lastError: Object.freeze({ code: errorCode, at: checkedAt })
        }))
        deps.log?.('warn', 'retrospect.snapshot.sync-failed', {
          connectionId, exchangeId: record.exchangeId, reason: errorCode
        })
        return { ok: false, errorCode }
      }
      snapshotStore.write(snapshot)
      await writeHealth(connectionId, (previous) => Object.freeze({
        ...(previous ?? emptyHealth),
        lastSnapshotAt: checkedAt,
        lastError: null
      }))
      deps.log?.('info', 'retrospect.snapshot.synced', {
        connectionId, exchangeId: record.exchangeId, status: snapshot.status
      })
      return { ok: true }
    } catch {
      const errorCode: ReasonCode = 'source-unreadable'
      await writeHealth(connectionId, (previous) => Object.freeze({
        ...(previous ?? emptyHealth),
        lastError: Object.freeze({ code: errorCode, at: checkedAt })
      }))
      deps.log?.('warn', 'retrospect.snapshot.sync-failed', {
        connectionId, exchangeId: record.exchangeId, reason: errorCode
      })
      return { ok: false, errorCode }
    }
  }

  return Object.freeze({
    getPortfolioSnapshot: async (input = {}) => {
      const state = await deps.readState()
      const snapshots = snapshotStore.readAll()
      const slots = state.slots.map((slot) => ({
        connectionId: slot.connectionId,
        exchangeId: slot.exchangeId,
        displayName: slot.displayName,
        configured: slot.connectionId !== null && slot.hasCredentials,
        enabled: slot.enabled,
        status: slot.status,
        failureCode: slot.failureCode,
        effectivePolicy: slot.effectivePolicy,
        lastErrorCode: slot.lastError?.code ?? null
      }))
      const readAt = state.readAt
      const pending = pendingExchanges(catalog).map((entry) => ({ exchangeId: entry.exchangeId }))
      if (input.connectionId === undefined) {
        return Object.freeze({ readAt, ...aggregatePortfolio({ slots, snapshots, now: readAt, pendingExchanges: pending }) })
      }
      const connectionId = input.connectionId
      const slot = slots.find((candidate) => candidate.connectionId === connectionId)
      if (slot === undefined) {
        return Object.freeze({
          readAt,
          connections: Object.freeze([]),
          coinGroups: Object.freeze([]),
          unmapped: Object.freeze([]),
          unsupported: Object.freeze([])
        })
      }
      return Object.freeze({
        readAt,
        ...aggregatePortfolio({
          slots: [slot],
          snapshots: snapshots.filter((snapshot) => snapshot.connectionId === connectionId),
          now: readAt,
          pendingExchanges: pending
        })
      })
    },
    refreshSnapshot: (connectionId: string) => {
      const existing = inFlight.get(connectionId)
      if (existing !== undefined) return existing
      const run = doRefresh(connectionId).finally(() => {
        if (inFlight.get(connectionId) === run) inFlight.delete(connectionId)
      })
      inFlight.set(connectionId, run)
      return run
    }
  })
}
