/**
 * 单连接交易同步（B3-2）：30 天滚动回补 / 增量抓取 → 原始记录与成交/收入幂等入库 →
 * 窗口内重建交易与收入归属。失败不覆盖旧账本、不推进游标；另一连接不受影响。
 */
import { randomUUID } from 'node:crypto'

import type { ExchangeDefinition, InstrumentMeta } from '../contracts/exchangeDefinition'
import type { ReasonCode } from '../contracts/states'
import type {
  SyncRunCounts, SyncRunStatus
} from '../contracts/tradeLedger'
import { reconstructTrades } from '../domain/tradeReconstruction'
import { fetchTradeData } from './tradeFetch'
import type { TradeLedgerStore } from './tradeLedgerStore'

export type TradeSyncMode = 'backfill' | 'resync' | 'incremental'

export type TradeSyncOutcome = Readonly<{
  runId: string
  status: SyncRunStatus
  counts: SyncRunCounts
  reasonCodes: readonly ReasonCode[]
  applied: boolean
}>

const DAY_MS = 24 * 60 * 60 * 1_000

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
}>): Promise<TradeSyncOutcome> {
  const { connectionId, exchangeId, definition, ledger } = input
  const nowMs = Date.parse(input.nowIso)
  const validNow = Number.isFinite(nowMs) ? nowMs : Date.now()
  const windowDays = definition.sync.backfillWindowDays
  const reconWindowStartMs = validNow - windowDays * DAY_MS
  const reconWindowStartIso = new Date(reconWindowStartMs).toISOString()

  let fetchStartMs = reconWindowStartMs
  if (input.mode === 'incremental') {
    const cursors = [
      ledger.readCursor(connectionId, exchangeId, 'trades'),
      ledger.readCursor(connectionId, exchangeId, 'income')
    ].map((cursor) => cursor?.cursor ?? null)
      .filter((cursor): cursor is string => cursor !== null)
      .map((cursor) => Date.parse(cursor))
      .filter((ms) => Number.isFinite(ms))
    if (cursors.length > 0) fetchStartMs = Math.max(reconWindowStartMs, Math.min(...cursors))
  }

  const kind = input.mode
  const runId = `run_${randomUUID()}`
  ledger.startSyncRun({
    runId, connectionId, exchangeId, kind, status: 'running', startedAt: input.nowIso,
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
      windowStartMs: fetchStartMs,
      windowEndMs: validNow,
      instruments: input.instruments,
      source: input.mode === 'incremental' ? 'rest-incremental' : 'rest-backfill'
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
        runId, status: 'failed' as const, counts,
        reasonCodes: fetched.reasonCodes, applied: false
      })
    }

    const executions = ledger.listExecutions(connectionId)
      .filter((execution) => execution.occurredAt >= reconWindowStartIso)
    const incomeEntries = ledger.listIncomeEntries(connectionId)
      .filter((entry) => entry.occurredAt >= reconWindowStartIso)
    const reconstruction = reconstructTrades({
      connectionId,
      exchangeId,
      windowStart: reconWindowStartIso,
      executions,
      incomeEntries,
      now: input.nowIso
    })
    ledger.applyReconstruction({
      connectionId,
      exchangeId,
      windowStart: reconWindowStartIso,
      result: reconstruction,
      appliedAt: input.nowIso
    })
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
