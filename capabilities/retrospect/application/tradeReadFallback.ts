/**
 * 无 SQLite 服务装配时的重同步兜底：只读检查成交/收入端点并记录请求时刻。
 * 生产装配注入 `tradeServiceFactory`，不会走这条路径；保留它只供轻量测试构造与兼容。
 */
import type { ExchangeCatalogEntry } from '../contracts/exchangeCatalog'
import type { RetrospectCommandErrorCode } from '../contracts/connectionState'
import type { ReasonCode } from '../contracts/states'
import { resolveWriteTarget } from '../domain/exchangeCatalog'
import type { createCredentialStore } from './credentialStore'
import type { createConnectionStore } from './connectionStore'
import { runReadOnlyEndpoints } from './exchangeProbe'
import { emptyConnectionHealth, type ConnectionHealthRecord } from './healthStore'

export type TradeResyncFallbackOutcome =
  | Readonly<{ ok: true }>
  | Readonly<{ ok: false; errorCode: RetrospectCommandErrorCode; missingFields?: readonly string[] }>

export async function runTradeReadOnlyResyncFallback(input: Readonly<{
  connectionId: string
  connectionStore: ReturnType<typeof createConnectionStore>
  credentialStore: ReturnType<typeof createCredentialStore>
  catalog: readonly ExchangeCatalogEntry[]
  now: () => string
  fetchImpl: typeof fetch
  writeHealth: (connectionId: string, mutate: (previous: ConnectionHealthRecord | undefined) => ConnectionHealthRecord) => Promise<void>
  log?: (level: 'info' | 'warn' | 'error', event: string, fields?: Readonly<Record<string, unknown>>) => void
}>): Promise<TradeResyncFallbackOutcome> {
  const document = await input.connectionStore.read()
  const record = document.connections.find((connection) => connection.connectionId === input.connectionId)
  if (record === undefined) return { ok: false, errorCode: 'connection-not-found' }
  const resolved = resolveWriteTarget(input.catalog, record.exchangeId)
  if (!resolved.ok) return { ok: false, errorCode: resolved.errorCode }
  if (!record.enabled) return { ok: false, errorCode: 'not-enabled' }
  if (!record.tradeSyncEnabled) return { ok: false, errorCode: 'not-enabled' }
  const definition = resolved.entry.definition
  const read = await input.credentialStore.readFields(record.connectionId, definition)
  if (!read.ok) {
    return read.missingFields === undefined
      ? { ok: false, errorCode: read.errorCode }
      : { ok: false, errorCode: read.errorCode, missingFields: read.missingFields }
  }
  const checkedAt = input.now()
  const nowMs = Number.isFinite(Date.parse(checkedAt)) ? Date.parse(checkedAt) : Date.now()
  const failure = await runReadOnlyEndpoints({
    definition,
    endpoints: [...definition.sync.endpoints.fills, ...definition.sync.endpoints.income],
    credentials: read.fields,
    nowMs,
    fetchImpl: input.fetchImpl
  })
  const emptyHealth = emptyConnectionHealth(record.exchangeId, definition.permissionChecks.map((check) => check.id))
  if (failure !== null) {
    await input.writeHealth(record.connectionId, (previous) => Object.freeze({
      ...(previous ?? emptyHealth),
      lastError: Object.freeze({ code: failure as ReasonCode, at: checkedAt })
    }))
    return { ok: false, errorCode: failure }
  }
  await input.writeHealth(record.connectionId, (previous) => Object.freeze({
    ...(previous ?? emptyHealth),
    lastResyncAt: checkedAt,
    lastTradeSyncAt: checkedAt,
    lastError: null
  }))
  input.log?.('info', 'retrospect.trades.read-check-passed', {
    connectionId: record.connectionId, exchangeId: record.exchangeId
  })
  return { ok: true }
}

/** 无 SQLite 交易服务装配时的读口兜底：只返回空视图，不假装有数据。 */
export function emptyTradeListView(readAt: string): import('../contracts/tradeRead').TradeListView {
  return Object.freeze({ readAt, trades: [], unassignedIncome: [], historyCoverage: [], baseAssets: [] })
}

export function emptyTradeDetailView(readAt: string): import('../contracts/tradeRead').TradeDetailView {
  return Object.freeze({
    readAt, trade: null, baseAsset: null, versions: [], executionLinks: [], incomeLinks: [],
    executions: [], unassignedIncome: [], historyCoverage: []
  })
}
