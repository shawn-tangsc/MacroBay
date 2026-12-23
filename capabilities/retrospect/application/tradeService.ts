/**
 * 交易同步服务（B3-2）：连接校验 → 标的缓存 → 只读同步/重建 → health 记录。
 * 与持仓快照互不共享写事务；失败不覆盖旧账本和游标。
 */
import { join } from 'node:path'

import type { PlatformWebSocketConstructor } from '@platform/network/platformWebSocket'

import type { ExchangeCatalogEntry } from '../contracts/exchangeCatalog'
import type { ExchangePermissionCheckId } from '../contracts/exchangeDefinition'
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
import { callReadEndpoint } from './exchangeProbe'
import { loadExchangeInstruments } from './instrumentMetadataService'
import { createPortfolioSnapshotStore } from './portfolioSnapshotStore'
import { createTradeLedgerStore } from './tradeLedgerStore'
import { shouldAdvanceBackfill, syncConnectionTradeData, type TradeSyncMode } from './tradeSyncService'
import { createTradeStreamManager } from './tradeStreamManager'

export type TradeSyncOutcome =
  | Readonly<{ ok: true; skippedSymbols?: readonly import('./tradeFetch').SkippedSymbol[]; failure?: import('./tradeFetch').TradeFetchFailure }>
  | Readonly<{ ok: false; errorCode: RetrospectCommandErrorCode; skippedSymbols?: readonly import('./tradeFetch').SkippedSymbol[]; failure?: import('./tradeFetch').TradeFetchFailure }>

export type TradeService = Readonly<{
  syncConnectionTrades: (connectionId: string, mode: TradeSyncMode) => Promise<TradeSyncOutcome>
  listTrades: (input?: TradeListInput) => Promise<TradeListView>
  getTradeDetail: (tradeId: string) => Promise<TradeDetailView>
  pruneSyncRuns: () => Promise<number>
  /** 按当前配置建立/拆除币安用户数据流（仅 realtime）；无平台 WebSocket 注入时为空操作。 */
  reconcileStreams: () => Promise<void>
  disposeStreams: () => void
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
  createPlatformWebSocket?: () => PlatformWebSocketConstructor
}>

export function createTradeService(deps: TradeServiceDeps): TradeService {
  const catalog = deps.catalog ?? exchangeCatalog
  const databasePath = join(deps.dataDir, 'retrospect.sqlite')
  const ledger = createTradeLedgerStore(databasePath)
  const instrumentStore = createInstrumentMetadataStore(databasePath)
  const snapshotStore = createPortfolioSnapshotStore(databasePath)
  const inFlight = new Set<string>()
  const streamSymbols = new Map<string, { spot: Set<string>; derivative: Set<string> }>()
  const rememberStreamSymbols = (connectionId: string, marketKind: 'spot' | 'derivative', symbols: readonly string[]): void => {
    const entry = streamSymbols.get(connectionId) ?? { spot: new Set<string>(), derivative: new Set<string>() }
    for (const symbol of symbols) entry[marketKind].add(symbol)
    streamSymbols.set(connectionId, entry)
  }

  // 流状态落 health 与快照/交易健康共用同一串行写口（writeHealth 内部队列），只合并 streams 字段。
  let streamStatusChain: Promise<void> = Promise.resolve()
  const recordStreamStatus = (event: Readonly<{
    connectionId: string; exchangeId: string; accountScope: string
    marketKind: 'spot' | 'derivative'; status: string; lastErrorCode: string | null
  }>): void => {
    streamStatusChain = streamStatusChain.then(async () => {
      const resolved = resolveWriteTarget(catalog, event.exchangeId)
      const permissionIds = resolved.ok ? resolved.entry.definition.permissionChecks.map((check) => check.id) : []
      try {
        await deps.writeHealth(event.connectionId, (previous) => {
          const base = previous ?? emptyConnectionHealth(event.exchangeId, permissionIds)
          const streams = [...(base.streams ?? [])]
          const next = Object.freeze({
            accountScope: event.accountScope, marketKind: event.marketKind,
            status: event.status as 'disabled' | 'connecting' | 'live' | 'reconnecting' | 'blocked',
            lastChangedAt: deps.now(), lastErrorCode: event.lastErrorCode
          })
          const index = streams.findIndex((item) =>
            item.accountScope === event.accountScope && item.marketKind === event.marketKind)
          if (index >= 0) streams[index] = next; else streams.push(next)
          return Object.freeze({ ...base, streams: Object.freeze(streams) })
        })
      } catch {
        // health 写失败不阻断流与同步；下次状态迁移会再写。
        deps.log?.('warn', 'retrospect.stream.status-write-failed', {
          connectionId: event.connectionId, accountScope: event.accountScope
        })
      }
    })
  }

  // 启动真相：health 里上一进程的 live/reconnecting/blocked 不属于当前进程。
  // 每次 reconcileStreams 先把不是当前目标的流写成 disabled；仍属目标的活动通道原样保留。
  const resetInactiveStreams = async (
    connectionId: string,
    exchangeId: string,
    permissionIds: readonly ExchangePermissionCheckId[],
    declared: readonly Readonly<{ accountScope: string; marketKind: 'spot' | 'derivative' }>[],
    desiredStatusByKey: ReadonlyMap<string, 'disabled' | 'connecting' | 'live' | 'reconnecting' | 'blocked'>
  ): Promise<void> => {
    try {
      await deps.writeHealth(connectionId, (previous) => {
        const base = previous ?? emptyConnectionHealth(exchangeId, permissionIds)
        const existing = [...(base.streams ?? [])]
        const seen = new Set(existing.map((item) => `${item.accountScope}:${item.marketKind}`))
        for (const channel of declared) {
          const key = `${channel.accountScope}:${channel.marketKind}`
          if (seen.has(key)) continue
          existing.push({
            accountScope: channel.accountScope, marketKind: channel.marketKind,
            status: desiredStatusByKey.get(key) ?? 'disabled',
            lastChangedAt: deps.now(), lastErrorCode: null
          })
        }
        const streams = existing.map((item) => {
          const key = `${item.accountScope}:${item.marketKind}`
          const status = desiredStatusByKey.get(key) ?? 'disabled'
          if (item.status === status && (status !== 'disabled' || item.lastErrorCode === null)) return item
          return Object.freeze({
            ...item, status, lastChangedAt: deps.now(), lastErrorCode: null
          })
        })
        return Object.freeze({ ...base, streams: Object.freeze(streams) })
      })
    } catch {
      deps.log?.('warn', 'retrospect.stream.reset-failed', { connectionId })
    }
  }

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
        const streamed = streamSymbols.get(connectionId)
        if (streamed !== undefined) {
          for (const symbol of streamed.spot) activeSpot.add(symbol)
          for (const symbol of streamed.derivative) activeDerivative.add(symbol)
        }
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
        const effectiveMode: TradeSyncMode = mode === 'incremental' && shouldAdvanceBackfill({
          definition,
          instruments: metadata.instruments,
          activeSpot: [...activeSpot].sort(),
          states: ledger.readBackfillStates(connectionId)
        }) ? 'backfill' : mode
        const outcome = await syncConnectionTradeData({
          connectionId,
          exchangeId: record.exchangeId,
          definition,
          credentials: read.fields,
          instruments: metadata.instruments,
          ledger,
          fetchImpl: deps.fetchImpl,
          nowIso: checkedAt,
          mode: effectiveMode,
          activeSymbols: {
            spot: [...activeSpot].sort(),
            derivative: [...activeDerivative].sort()
          },
          marks
        })
        if (outcome.status === 'succeeded') {
          streamSymbols.delete(connectionId)
          const stillPending = shouldAdvanceBackfill({
            definition,
            instruments: metadata.instruments,
            activeSpot: [...activeSpot].sort(),
            states: ledger.readBackfillStates(connectionId)
          })
          await deps.writeHealth(connectionId, (previous) => Object.freeze({
            ...(previous ?? emptyHealth),
            ...(mode === 'resync' ? { lastResyncAt: checkedAt } : {}),
            lastTradeSyncAt: checkedAt,
            tradeSyncComplete: !stillPending,
            lastError: null
          }))
          deps.log?.('info', 'retrospect.trades.synced', {
            connectionId, exchangeId: record.exchangeId, mode: effectiveMode,
            fetched: outcome.counts.fetched, inserted: outcome.counts.inserted,
            ...(outcome.skippedSymbols.length === 0 ? {} : { skipped: outcome.skippedSymbols.length, skippedSymbols: outcome.skippedSymbols })
          })
          return { ok: true, ...(outcome.skippedSymbols.length === 0 ? {} : { skippedSymbols: outcome.skippedSymbols }), ...(outcome.failure === undefined ? {} : { failure: outcome.failure }) }
        }
        const errorCode = outcome.reasonCodes[0] ?? 'source-unreadable'
        await deps.writeHealth(connectionId, (previous) => Object.freeze({
          ...(previous ?? emptyHealth),
          lastError: Object.freeze({ code: errorCode, at: checkedAt })
        }))
        deps.log?.('warn', 'retrospect.trades.sync-failed', {
          connectionId, exchangeId: record.exchangeId, mode: effectiveMode, reason: errorCode,
          ...(outcome.failure === undefined ? {} : { endpoint: outcome.failure.endpointId, symbol: outcome.failure.symbol, exchangeCode: outcome.failure.exchangeCode })
        })
        return { ok: false, errorCode, ...(outcome.skippedSymbols.length === 0 ? {} : { skippedSymbols: outcome.skippedSymbols }), ...(outcome.failure === undefined ? {} : { failure: outcome.failure }) }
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
      const executions = ledger.listExecutions(record.connectionId)
        .filter((execution) => execution.marketKind === 'spot')
      const earliest = executions.map((execution) => execution.occurredAt).sort()[0] ?? null
      const states = ledger.readBackfillStates(record.connectionId, 'spot')
      const stateComplete = states.length > 0 && states.every((state) => state.completedAt !== null)
      const documentedFloorAt = spot.mode === 'documented-floor'
        ? new Date((Number.isFinite(nowMs) ? nowMs : Date.now())
          - (spot.documentedRetentionDays ?? 90) * 24 * 60 * 60 * 1_000).toISOString()
        : null
      const boundaryKind: TradeHistoryCoverage['boundaryKind'] = spot.mode === 'documented-floor'
        ? 'documented-floor'
        : earliest === null ? 'none' : 'earliest-returned'
      const missingReasons = new Set<TradeHistoryCoverage['missingReasons'][number]>()
      let olderHistoryUnavailable: boolean
      if (spot.mode === 'documented-floor') {
        // 交易所只保留固定回溯期：更早历史必然不可取回；首轮未完成/未同步另外标明。
        olderHistoryUnavailable = true
        missingReasons.add('history-window-truncated')
        if (!stateComplete) missingReasons.add('not-yet-synced')
      } else if (earliest === null && states.length === 0) {
        // 尚未回补过（无成交也无断点）：不能声称已到最早。
        olderHistoryUnavailable = true
        missingReasons.add('not-yet-synced')
      } else if (!stateComplete) {
        // 回补仍在进行/未覆盖全部已知 symbol：更早历史可能还能取，不能显示已到最早。
        olderHistoryUnavailable = true
        missingReasons.add('history-window-truncated')
        if (states.length === 0) missingReasons.add('not-yet-synced')
      } else {
        olderHistoryUnavailable = false
      }
      coverage.push(Object.freeze({
        connectionId: record.connectionId,
        exchangeId: record.exchangeId,
        marketKind: 'spot' as const,
        earliestAvailableAt: earliest,
        documentedFloorAt,
        boundaryKind,
        olderHistoryUnavailable,
        ...(spot.perSymbol ? { scopeNote: 'known-spot-symbols' as const } : { scopeNote: 'all-spot-symbols' as const }),
        missingReasons: Object.freeze([...missingReasons])
      }))
    }
    return Object.freeze(coverage)
  }

  const baseAssetOf = (exchangeId: string, marketKind: 'spot' | 'derivative', nativeInstrumentId: string): string | null => {
    const meta = instrumentStore.read(exchangeId).instruments
      .find((item) => item.marketKind === marketKind && item.nativeInstrumentId === nativeInstrumentId)
    return meta?.baseAsset ?? null
  }

  const listTrades = async (input: TradeListInput = {}): Promise<TradeListView> => {
    const filter = input.marketKind ?? 'all'
    const trades = ledger.readTrades(input.connectionId)
      .filter((trade) => filter === 'all' || trade.marketKind === filter)
      .slice()
      .sort((left, right) => right.openedAt.localeCompare(left.openedAt) || left.tradeId.localeCompare(right.tradeId))
    // 连接集合来自连接记录（不是从 trades 推导）：只有未归属收入、没有交易的连接也要列出。
    const document = await deps.connectionStore.read()
    const connectionIds = input.connectionId === undefined
      ? document.connections.map((connection) => connection.connectionId)
      : [input.connectionId]
    const unassignedIncome = connectionIds.flatMap((id) => [...ledger.readUnassignedIncome(id)])
      .filter((entry) => filter === 'all' || entry.marketKind === filter)
      .sort((left, right) => right.occurredAt.localeCompare(left.occurredAt) || left.id.localeCompare(right.id))
    const baseAssets = new Map<string, TradeListView['baseAssets'][number]>()
    for (const trade of trades) {
      const key = `${trade.connectionId}|${trade.marketKind}|${trade.nativeInstrumentId}`
      if (baseAssets.has(key)) continue
      baseAssets.set(key, Object.freeze({
        connectionId: trade.connectionId, exchangeId: trade.exchangeId,
        marketKind: trade.marketKind, nativeInstrumentId: trade.nativeInstrumentId,
        baseAsset: baseAssetOf(trade.exchangeId, trade.marketKind, trade.nativeInstrumentId)
      }))
    }
    return Object.freeze({
      readAt: deps.now(),
      trades: Object.freeze(trades),
      unassignedIncome: Object.freeze(unassignedIncome),
      historyCoverage: await coverageFor(input.connectionId),
      baseAssets: Object.freeze([...baseAssets.values()])
    })
  }

  const getTradeDetail = async (tradeId: string): Promise<TradeDetailView> => {
    const trade = ledger.readTrade(tradeId)
    if (trade === null) {
      return Object.freeze({
        readAt: deps.now(), trade: null, baseAsset: null, versions: [], executionLinks: [], incomeLinks: [],
        executions: [], unassignedIncome: [], historyCoverage: []
      })
    }
    const executionLinks = ledger.readExecutionLinks(tradeId)
    const linkedIds = new Set(executionLinks.map((link) => link.executionId))
    const executions = ledger.listExecutions(trade.connectionId)
      .filter((execution) => linkedIds.has(execution.executionId))
      .slice()
      .sort((left, right) => left.occurredAt.localeCompare(right.occurredAt)
        || left.executionId.localeCompare(right.executionId))
    return Object.freeze({
      readAt: deps.now(),
      trade,
      baseAsset: baseAssetOf(trade.exchangeId, trade.marketKind, trade.nativeInstrumentId),
      versions: ledger.readTradeVersions(tradeId),
      executionLinks,
      incomeLinks: ledger.readIncomeLinks(tradeId),
      executions: Object.freeze(executions),
      unassignedIncome: Object.freeze(
        [...ledger.readUnassignedIncome(trade.connectionId)]
          .sort((left, right) => right.occurredAt.localeCompare(left.occurredAt) || left.id.localeCompare(right.id))
      ),
      historyCoverage: await coverageFor(trade.connectionId)
    })
  }

  const streamManager = deps.createPlatformWebSocket === undefined
    ? undefined
    : createTradeStreamManager({
      createPlatformWebSocket: deps.createPlatformWebSocket(),
      sync: async (connectionId) => { await syncConnectionTrades(connectionId, 'incremental') },
      onSymbols: rememberStreamSymbols,
      onStatus: recordStreamStatus,
      ...(deps.log === undefined ? {} : { log: deps.log })
    })

  const reconcileStreams = async (): Promise<void> => {
    const document = await deps.connectionStore.read()
    const targets = []
    const managerStates = new Map(
      (streamManager?.snapshot() ?? []).map((item) => [item.key, item.state] as const))
    for (const record of document.connections) {
      const resolved = resolveWriteTarget(catalog, record.exchangeId)
      if (!resolved.ok) continue
      const definition = resolved.entry.definition
      const desiredStatusByKey = new Map<string, 'connecting' | 'live' | 'reconnecting' | 'blocked'>()
      const channelDefs = definition.sync.stream?.channels ?? []
      if (
        streamManager !== undefined
        && record.enabled
        && record.tradeSyncEnabled
        && (record.syncPolicy ?? document.syncDefaults.policy) === 'realtime'
        && definition.sync.realtime === 'stream'
        && channelDefs.length > 0
      ) {
        const read = await deps.credentialStore.readFields(record.connectionId, definition)
        if (read.ok) {
          for (const channel of channelDefs) {
            const renewEndpoint = channel.renewEndpoint
            const renewIntervalMs = channel.renewIntervalMs
            const renewKeyParam = channel.renewKeyParam
            const managerState = managerStates.get(`${record.connectionId}:${channel.accountScope}`)
            desiredStatusByKey.set(
              `${channel.accountScope}:${channel.marketKind}`,
              managerState === undefined || managerState === 'closed' ? 'connecting' : managerState
            )
            targets.push({
              key: `${record.connectionId}:${channel.accountScope}`,
              connectionId: record.connectionId,
              exchangeId: record.exchangeId,
              accountScope: channel.accountScope,
              marketKind: channel.marketKind,
              websocketBaseUrl: channel.websocketBaseUrl,
              backoffMs: definition.rateLimit.backoffMs,
              createListenKey: async (): Promise<string | null> => {
                const nowIso = deps.now()
                const result = await callReadEndpoint({
                  definition, endpoint: channel.listenKeyEndpoint, credentials: read.fields,
                  nowMs: Number.isFinite(Date.parse(nowIso)) ? Date.parse(nowIso) : Date.now(),
                  fetchImpl: deps.fetchImpl, afterCredentialProbe: true
                })
                if (!result.ok) return null
                const raw = result.raw
                if (typeof raw !== 'object' || raw === null) return null
                const listenKey = (raw as Record<string, unknown>).listenKey
                return typeof listenKey === 'string' && listenKey !== '' ? listenKey : null
              },
              ...(renewEndpoint === undefined || renewIntervalMs === undefined
                ? {} : {
                  renewIntervalMs,
                  renewListenKey: async (listenKey: string): Promise<boolean> => {
                    const nowIso = deps.now()
                    const result = await callReadEndpoint({
                      definition, endpoint: renewEndpoint, credentials: read.fields,
                      nowMs: Number.isFinite(Date.parse(nowIso)) ? Date.parse(nowIso) : Date.now(),
                      fetchImpl: deps.fetchImpl, afterCredentialProbe: true,
                      ...(renewKeyParam === undefined ? {} : { query: { [renewKeyParam]: listenKey } })
                    })
                    return result.ok
                  }
                }),
              parseSignals: (raw: unknown) => definition.tradeData.streamSignals?.(raw)
                ?? { listenKeyExpired: false, symbols: [] }
            })
          }
        }
      }
      await resetInactiveStreams(
        record.connectionId, record.exchangeId,
        definition.permissionChecks.map((check) => check.id),
        channelDefs, desiredStatusByKey
      )
    }
    streamManager?.reconcile(targets)
    await streamStatusChain
  }

  return Object.freeze({
    syncConnectionTrades,
    listTrades,
    getTradeDetail,
    pruneSyncRuns: async () => ledger.pruneSyncRuns(deps.now()),
    reconcileStreams,
    disposeStreams: () => { streamManager?.dispose() },
    close: () => { streamManager?.dispose(); snapshotStore.close(); ledger.close() }
  })
}
