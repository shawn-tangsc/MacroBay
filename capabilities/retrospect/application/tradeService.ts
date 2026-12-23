/**
 * 交易同步服务（B3-2）：连接校验 → 标的缓存 → 只读同步/重建 → health 记录。
 * 与持仓快照互不共享写事务；失败不覆盖旧账本和游标。
 */
import { join } from 'node:path'

import type { ExchangeCatalogEntry } from '../contracts/exchangeCatalog'
import type { RetrospectCommandErrorCode } from '../contracts/connectionState'
import type { ReconstructionMark, TradeHistoryCoverage } from '../contracts/tradeLedger'
import type { TradeDetailView, TradeListInput, TradeListView } from '../contracts/tradeRead'
import { exchangeCatalog } from '../sources/exchanges/catalog'
import { resolveWriteTarget } from '../domain/exchangeCatalog'
import { compareMoney } from '../domain/money'
import type { createCredentialStore } from './credentialStore'
import type { createConnectionStore } from './connectionStore'
import { emptyConnectionHealth, type ConnectionHealthRecord } from './healthStore'
import { createInstrumentMetadataStore } from './instrumentMetadataStore'
import { loadExchangeInstruments } from './instrumentMetadataService'
import { createPortfolioSnapshotStore } from './portfolioSnapshotStore'
import { createTradeLedgerStore } from './tradeLedgerStore'
import { syncConnectionTradeData, type TradeSyncMode } from './tradeSyncService'

export type TradeSyncOutcome =
  | Readonly<{ ok: true }>
  | Readonly<{ ok: false; errorCode: RetrospectCommandErrorCode }>

export type TradeService = Readonly<{
  syncConnectionTrades: (connectionId: string, mode: TradeSyncMode) => Promise<TradeSyncOutcome>
  listTrades: (input?: TradeListInput) => Promise<TradeListView>
  getTradeDetail: (tradeId: string) => Promise<TradeDetailView>
  pruneSyncRuns: () => Promise<number>
  close: () => void
}>

export type TradeServiceDeps = Readonly<{
  dataDir: string
  catalog?: readonly ExchangeCatalogEntry[]
  now: () => string
  fetchImpl: typeof fetch
  log?: (level: 'info' | 'warn' | 'error', event: string, fields?: Readonly<Record<string, unknown>>) => void
  connectionStore: ReturnType<typeof createConnectionStore>
  writeHealth: (connectionId: string, mutate: (previous: ConnectionHealthRecord | undefined) => ConnectionHealthRecord) => Promise<void>
  credentialStore: ReturnType<typeof createCredentialStore>
}>

export function createTradeService(deps: TradeServiceDeps): TradeService {
  const catalog = deps.catalog ?? exchangeCatalog
  const databasePath = join(deps.dataDir, 'retrospect.sqlite')
  const ledger = createTradeLedgerStore(databasePath)
  const instrumentStore = createInstrumentMetadataStore(databasePath)
  const snapshotStore = createPortfolioSnapshotStore(databasePath)
  const inFlight = new Set<string>()

  const syncConnectionTrades = async (connectionId: string, mode: TradeSyncMode): Promise<TradeSyncOutcome> => {
    if (inFlight.has(connectionId)) return { ok: false, errorCode: 'sync-in-progress' }
    inFlight.add(connectionId)
    try {
      const document = await deps.connectionStore.read()
      const record = document.connections.find((connection) => connection.connectionId === connectionId)
      if (record === undefined) return { ok: false, errorCode: 'connection-not-found' }
      const resolved = resolveWriteTarget(catalog, record.exchangeId)
      if (!resolved.ok) return { ok: false, errorCode: resolved.errorCode }
      if (!record.enabled) return { ok: false, errorCode: 'not-enabled' }
      if (!record.tradeSyncEnabled) return { ok: false, errorCode: 'not-enabled' }
      const definition = resolved.entry.definition
      const read = await deps.credentialStore.readFields(record.connectionId, definition)
      if (!read.ok) return { ok: false, errorCode: read.errorCode }
      const checkedAt = deps.now()
      const emptyHealth = emptyConnectionHealth(
        record.exchangeId, definition.permissionChecks.map((check) => check.id)
      )
      try {
        const metadata = await loadExchangeInstruments({
          definition,
          credentials: read.fields,
          fetchImpl: deps.fetchImpl,
          now: deps.now,
          store: instrumentStore
        })
        const snapshot = snapshotStore.read(connectionId)
        const activeSpot = new Set<string>()
        const activeDerivative = new Set<string>()
        for (const account of snapshot?.accounts ?? []) {
          if (account.status !== 'ok') continue
          for (const balance of account.balances ?? []) {
            if (balance.nativeInstrumentId !== null && balance.total !== null
              && compareMoney(balance.total, '0') > 0) activeSpot.add(balance.nativeInstrumentId)
          }
          for (const position of account.positions ?? []) {
            if (position.nativeInstrumentId !== '') activeDerivative.add(position.nativeInstrumentId)
          }
        }
        const marks: ReconstructionMark[] = []
        for (const account of snapshot?.accounts ?? []) {
          if (account.status !== 'ok') continue
          for (const position of account.positions ?? []) {
            if (position.markPrice === null) continue
            marks.push({
              accountScope: account.accountScope,
              marketKind: 'derivative',
              nativeInstrumentId: position.nativeInstrumentId,
              instrumentId: position.instrumentId,
              price: position.markPrice,
              observedAt: snapshot?.observedAt ?? checkedAt
            })
          }
        }
        const outcome = await syncConnectionTradeData({
          connectionId,
          exchangeId: record.exchangeId,
          definition,
          credentials: read.fields,
          instruments: metadata.instruments,
          ledger,
          fetchImpl: deps.fetchImpl,
          nowIso: checkedAt,
          mode,
          activeSymbols: {
            spot: [...activeSpot].sort(),
            derivative: [...activeDerivative].sort()
          },
          marks
        })
        if (outcome.status === 'succeeded') {
          await deps.writeHealth(connectionId, (previous) => Object.freeze({
            ...(previous ?? emptyHealth),
            ...(mode === 'resync' ? { lastResyncAt: checkedAt } : {}),
            lastError: null
          }))
          deps.log?.('info', 'retrospect.trades.synced', {
            connectionId, exchangeId: record.exchangeId, mode,
            fetched: outcome.counts.fetched, inserted: outcome.counts.inserted
          })
          return { ok: true }
        }
        const errorCode = outcome.reasonCodes[0] ?? 'unknown'
        await deps.writeHealth(connectionId, (previous) => Object.freeze({
          ...(previous ?? emptyHealth),
          lastError: Object.freeze({ code: errorCode, at: checkedAt })
        }))
        deps.log?.('warn', 'retrospect.trades.sync-failed', {
          connectionId, exchangeId: record.exchangeId, mode, reason: errorCode
        })
        return { ok: false, errorCode }
      } catch {
        const errorCode = 'source-unreadable' as const
        await deps.writeHealth(connectionId, (previous) => Object.freeze({
          ...(previous ?? emptyHealth),
          lastError: Object.freeze({ code: errorCode, at: checkedAt })
        }))
        deps.log?.('warn', 'retrospect.trades.sync-failed', {
          connectionId, exchangeId: record.exchangeId, mode, reason: errorCode
        })
        return { ok: false, errorCode }
      }
    } finally {
      inFlight.delete(connectionId)
    }
  }

  const coverageFor = async (connectionId?: string): Promise<readonly TradeHistoryCoverage[]> => {
    const document = await deps.connectionStore.read()
    const readAt = deps.now()
    const nowMs = Date.parse(readAt)
    const coverage: TradeHistoryCoverage[] = []
    for (const record of document.connections) {
      if (connectionId !== undefined && record.connectionId !== connectionId) continue
      const resolved = resolveWriteTarget(catalog, record.exchangeId)
      if (!resolved.ok) continue
      const spot = resolved.entry.definition.sync.tradeWindows.spot
      const spotExecutions = ledger.listExecutions(record.connectionId)
        .filter((execution) => execution.marketKind === 'spot')
      const earliest = spotExecutions.map((execution) => execution.occurredAt).sort()[0] ?? null
      const documentedFloorAt = spot.mode === 'documented-floor'
        ? new Date((Number.isFinite(nowMs) ? nowMs : Date.now())
          - (spot.documentedRetentionDays ?? 90) * 24 * 60 * 60 * 1_000).toISOString()
        : null
      const boundaryKind: TradeHistoryCoverage['boundaryKind'] = spot.mode === 'documented-floor'
        ? 'documented-floor'
        : earliest === null ? 'none' : 'earliest-returned'
      coverage.push(Object.freeze({
        connectionId: record.connectionId,
        exchangeId: record.exchangeId,
        marketKind: 'spot' as const,
        earliestAvailableAt: earliest,
        documentedFloorAt,
        boundaryKind,
        olderHistoryUnavailable: spot.mode === 'documented-floor' || earliest !== null,
        ...(spot.perSymbol ? { scopeNote: 'known-spot-symbols' as const } : { scopeNote: 'all-spot-symbols' as const }),
        missingReasons: []
      }))
    }
    return Object.freeze(coverage)
  }

  const listTrades = async (input: TradeListInput = {}): Promise<TradeListView> => {
    const filter = input.marketKind ?? 'all'
    const trades = ledger.readTrades(input.connectionId)
      .filter((trade) => filter === 'all' || trade.marketKind === filter)
      .slice()
      .sort((left, right) => right.openedAt.localeCompare(left.openedAt) || left.tradeId.localeCompare(right.tradeId))
    const connectionIds = input.connectionId === undefined
      ? [...new Set(trades.map((trade) => trade.connectionId))]
      : [input.connectionId]
    const unassignedIncome = connectionIds.flatMap((id) => [...ledger.readUnassignedIncome(id)])
      .sort((left, right) => right.occurredAt.localeCompare(left.occurredAt) || left.id.localeCompare(right.id))
    return Object.freeze({
      readAt: deps.now(),
      trades: Object.freeze(trades),
      unassignedIncome: Object.freeze(unassignedIncome),
      historyCoverage: await coverageFor(input.connectionId)
    })
  }

  const getTradeDetail = async (tradeId: string): Promise<TradeDetailView> => {
    const trade = ledger.readTrade(tradeId)
    if (trade === null) {
      return Object.freeze({
        readAt: deps.now(), trade: null, versions: [], executionLinks: [], incomeLinks: [],
        unassignedIncome: [], historyCoverage: []
      })
    }
    return Object.freeze({
      readAt: deps.now(),
      trade,
      versions: ledger.readTradeVersions(tradeId),
      executionLinks: ledger.readExecutionLinks(tradeId),
      incomeLinks: ledger.readIncomeLinks(tradeId),
      unassignedIncome: Object.freeze(
        [...ledger.readUnassignedIncome(trade.connectionId)]
          .sort((left, right) => right.occurredAt.localeCompare(left.occurredAt) || left.id.localeCompare(right.id))
      ),
      historyCoverage: await coverageFor(trade.connectionId)
    })
  }

  return Object.freeze({
    syncConnectionTrades,
    listTrades,
    getTradeDetail,
    pruneSyncRuns: async () => ledger.pruneSyncRuns(deps.now()),
    close: () => { snapshotStore.close(); ledger.close() }
  })
}
