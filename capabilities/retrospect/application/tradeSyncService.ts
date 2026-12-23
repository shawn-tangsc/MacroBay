/**
 * 单连接交易同步（B3-2 + 2026-12-23 市场分轨/现货长期口径）：
 * - 合约：30×24h 滚动回补 + 带重叠回看的增量；窗口跨越由重建标 needs-review；
 * - 现货：不复用 30 天窗口——OKX documented-floor 取近 90 天；币安按活跃已知 symbol 用 fromId
 *   从本地最早继续向历史回补（每轮有限页），本地永久保留；
 * - 原始记录/成交/收入幂等入库；全部端点成功才重建并替换窗口内派生交易；
 *   失败不覆盖旧账本、不推进游标。
 */
import { randomUUID } from 'node:crypto'

import type { ExchangeDefinition, InstrumentMeta } from '../contracts/exchangeDefinition'
import type { ReasonCode } from '../contracts/states'
import type { SyncRunCounts, SyncRunStatus, TradeBackfillState } from '../contracts/tradeLedger'
import { compareMoney } from '../domain/money'
import { reconstructTrades } from '../domain/tradeReconstruction'
import { fetchTradeData, type SpotSymbolFetch } from './tradeFetch'
import type { TradeLedgerStore } from './tradeLedgerStore'

export type TradeSyncMode = 'backfill' | 'resync' | 'incremental'

export type TradeSyncOutcome = Readonly<{
  runId: string
  status: SyncRunStatus
  counts: SyncRunCounts
  reasonCodes: readonly ReasonCode[]
  applied: boolean
}>

export const INCREMENTAL_OVERLAP_MS = 12 * 60 * 60 * 1_000
const DAY_MS = 24 * 60 * 60 * 1_000

function numericNextId(ids: readonly (string | null)[]): string {
  let max = -1
  for (const id of ids) {
    if (id === null || !/^\d+$/u.test(id)) continue
    const value = Number(id)
    if (Number.isFinite(value) && value > max) max = value
  }
  return String(max + 1)
}

export async function syncConnectionTradeData(input: Readonly<{
  connectionId: string
  exchangeId: string
  definition: ExchangeDefinition
  credentials: Readonly<Record<string, string>>
  instruments: readonly InstrumentMeta[]
  ledger: TradeLedgerStore
  fetchImpl: typeof fetch
  nowIso: string
  mode: TradeSyncMode
  activeSymbols?: Readonly<{ spot: readonly string[]; derivative: readonly string[] }>
  sleep?: (ms: number) => Promise<void>
}>): Promise<TradeSyncOutcome> {
  const { connectionId, exchangeId, definition, ledger } = input
  const nowMsRaw = Date.parse(input.nowIso)
  const validNow = Number.isFinite(nowMsRaw) ? nowMsRaw : Date.now()
  const tradeWindows = definition.sync.tradeWindows
  const derivativeLookbackMs = tradeWindows.derivative.lookbackDays * DAY_MS
  const derivativeStartMs = validNow - derivativeLookbackMs
  const derivativeStartIso = new Date(derivativeStartMs).toISOString()
  const windowsForReconstruction = Object.freeze({ spot: null, derivative: derivativeStartIso })

  const cursorIso = [
    ledger.readCursor(connectionId, exchangeId, 'trades'),
    ledger.readCursor(connectionId, exchangeId, 'income')
  ].map((cursor) => cursor?.cursor ?? null)
    .filter((cursor): cursor is string => cursor !== null)
    .map((cursor) => Date.parse(cursor))
    .filter((ms) => Number.isFinite(ms))
  const cursorMs = cursorIso.length === 0 ? null : Math.min(...cursorIso)

  const derivativeFetchStartMs = input.mode === 'incremental' && cursorMs !== null
    ? Math.max(derivativeStartMs, cursorMs - INCREMENTAL_OVERLAP_MS)
    : derivativeStartMs

  const storedSpot = ledger.listExecutions(connectionId).filter((item) => item.marketKind === 'spot')
  const storedDerivative = ledger.listExecutions(connectionId).filter((item) => item.marketKind === 'derivative')
  const activeSpot = new Set<string>([
    ...(input.activeSymbols?.spot ?? []),
    ...storedSpot.map((item) => item.nativeInstrumentId)
  ])
  const activeDerivative = new Set<string>([
    ...(input.activeSymbols?.derivative ?? []),
    ...storedDerivative.map((item) => item.nativeInstrumentId)
  ])

  let spotFetchWindow: Readonly<{ startMs: number; endMs: number }> | null = null
  let spotSymbols: readonly SpotSymbolFetch[] | undefined
  const spotConfig = tradeWindows.spot
  if (spotConfig.mode === 'documented-floor') {
    const retentionDays = spotConfig.documentedRetentionDays ?? 90
    const floorMs = validNow - retentionDays * DAY_MS
    const start = input.mode === 'incremental' && cursorMs !== null
      ? Math.max(floorMs, cursorMs - INCREMENTAL_OVERLAP_MS)
      : floorMs
    spotFetchWindow = { startMs: start, endMs: validNow }
  } else {
    // earliest-available/perSymbol：回补/重同步用 fromId 从本地最早继续向历史取；增量只带重叠回看。
    if (input.mode === 'incremental') {
      const start = cursorMs === null ? validNow - INCREMENTAL_OVERLAP_MS : cursorMs - INCREMENTAL_OVERLAP_MS
      spotSymbols = [...activeSpot].sort().map((symbol) => ({
        symbol, window: { startMs: start, endMs: validNow }
      }))
    } else {
      spotSymbols = [...activeSpot].sort().map((symbol) => {
        const ids = storedSpot.filter((item) => item.nativeInstrumentId === symbol)
          .map((item) => item.exchangeRecordId)
        return { symbol, window: null, initialCursor: numericNextId(ids) }
      })
    }
  }

  const runId = `run_${randomUUID()}`
  ledger.startSyncRun({
    runId, connectionId, exchangeId, kind: input.mode, status: 'running', startedAt: input.nowIso,
    finishedAt: null, counts: { fetched: 0, inserted: 0, duplicates: 0 }, failureReasonCode: null
  })

  try {
    const fetched = await fetchTradeData({
      definition,
      connectionId,
      credentials: input.credentials,
      fetchImpl: input.fetchImpl,
      nowIso: input.nowIso,
      nowMs: validNow,
      windows: {
        spot: spotFetchWindow,
        derivative: { startMs: derivativeFetchStartMs, endMs: validNow }
      },
      ...(spotSymbols === undefined ? {} : { spotSymbols }),
      ...(input.mode === 'incremental' && activeDerivative.size > 0
        ? { derivativeSymbols: [...activeDerivative].sort() } : {}),
      instruments: input.instruments,
      source: input.mode === 'incremental' ? 'rest-incremental' : 'rest-backfill',
      ...(input.sleep === undefined ? {} : { sleep: input.sleep })
    })

    ledger.appendRawRecords(fetched.rawRecords)
    const execResult = ledger.upsertExecutions(fetched.executions)
    const incomeResult = ledger.upsertIncomeEntries(fetched.incomes)
    const totalFetched = fetched.executions.length + fetched.incomes.length
    const counts: SyncRunCounts = {
      fetched: totalFetched,
      inserted: execResult.inserted + incomeResult.inserted,
      duplicates: totalFetched - execResult.inserted - incomeResult.inserted
    }

    if (!fetched.ok) {
      ledger.finishSyncRun(runId, 'failed', counts, input.nowIso, fetched.reasonCodes[0] ?? 'unknown')
      return Object.freeze({
        runId, status: 'failed' as const, counts, reasonCodes: fetched.reasonCodes, applied: false
      })
    }

    // 传入该连接全部已存记录：重建函数按市场窗口自行剔除窗口前已平仓历史、
    // 把窗口前开仓的合约交易标成 needs-review；窗口外事实由 store 保留。
    const executions = ledger.listExecutions(connectionId)
    const incomeEntries = ledger.listIncomeEntries(connectionId)
    const reconstruction = reconstructTrades({
      connectionId,
      exchangeId,
      windows: windowsForReconstruction,
      executions,
      incomeEntries,
      now: input.nowIso
    })
    ledger.applyReconstruction({
      connectionId,
      exchangeId,
      windows: { spot: null, derivative: derivativeStartIso },
      result: reconstruction,
      appliedAt: input.nowIso
    })

    // 现货回补状态（覆盖说明的派生输入）：只记事实最早点与完成时刻，不编造。
    const allSpot = executions.filter((item) => item.marketKind === 'spot')
    const writeState = (symbolKey: string): void => {
      const rows = symbolKey === '*'
        ? allSpot
        : allSpot.filter((item) => item.nativeInstrumentId === symbolKey)
      const sorted = rows.slice().sort((left, right) => left.occurredAt.localeCompare(right.occurredAt))
      const earliest = sorted[0]
      const previous = ledger.readBackfillStates(connectionId, 'spot').find((item) => item.symbolKey === symbolKey)
      const state: TradeBackfillState = {
        connectionId,
        exchangeId,
        marketKind: 'spot',
        symbolKey,
        earliestTradeId: earliest?.exchangeRecordId ?? previous?.earliestTradeId ?? null,
        earliestAt: earliest?.occurredAt ?? previous?.earliestAt ?? null,
        completedAt: input.mode === 'incremental'
          ? previous?.completedAt ?? null
          : input.nowIso,
        updatedAt: input.nowIso
      }
      ledger.writeBackfillState(state)
    }
    if (spotConfig.mode === 'documented-floor') {
      writeState('*')
    } else {
      for (const symbol of activeSpot) writeState(symbol)
    }

    ledger.writeCursor({
      connectionId, exchangeId, stream: 'trades', cursor: input.nowIso, updatedAt: input.nowIso
    })
    ledger.writeCursor({
      connectionId, exchangeId, stream: 'income', cursor: input.nowIso, updatedAt: input.nowIso
    })
    ledger.finishSyncRun(runId, 'succeeded', counts, input.nowIso, null)
    return Object.freeze({
      runId, status: 'succeeded' as const, counts, reasonCodes: [], applied: true
    })
  } catch {
    ledger.finishSyncRun(runId, 'failed', { fetched: 0, inserted: 0, duplicates: 0 }, input.nowIso, 'source-unreadable')
    return Object.freeze({
      runId, status: 'failed' as const,
      counts: { fetched: 0, inserted: 0, duplicates: 0 },
      reasonCodes: ['source-unreadable' as const], applied: false
    })
  }
}
