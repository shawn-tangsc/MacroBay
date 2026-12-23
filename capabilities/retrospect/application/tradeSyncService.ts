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
import type {
  ExecutionRecord, ReconstructionMark, SyncRunCounts, SyncRunStatus, TradeBackfillState
} from '../contracts/tradeLedger'
import { compareMoney } from '../domain/money'
import { reconstructTrades } from '../domain/tradeReconstruction'
import {
  fetchTradeData, type SkippedSymbol, type SpotSymbolFetch, type TradeFetchFailure
} from './tradeFetch'
import type { TradeLedgerStore } from './tradeLedgerStore'

export type TradeSyncMode = 'backfill' | 'resync' | 'incremental'

export type TradeSyncOutcome = Readonly<{
  runId: string
  status: SyncRunStatus
  counts: SyncRunCounts
  reasonCodes: readonly ReasonCode[]
  applied: boolean
  skippedSymbols: readonly SkippedSymbol[]
  failure?: TradeFetchFailure
}>

export const INCREMENTAL_OVERLAP_MS = 12 * 60 * 60 * 1_000
const DAY_MS = 24 * 60 * 60 * 1_000
/** 每轮最多推进的合约 symbol 数；用尽后由 trade_backfill_state 下一轮继续，不从头重复。 */
const DERIVATIVE_SYMBOLS_PER_RUN = 10


function definitionEndpointsNeedsInstrument(definition: ExchangeDefinition): boolean {
  return definition.sync.endpoints.fills.some((endpoint) =>
    endpoint.marketKind === 'derivative' && endpoint.needsInstrument === true)
}

/** 是否存在尚未走完的长回补队列：定时任务据此先跑 backfill 分轮推进，完成后再 incremental。 */
export function shouldAdvanceBackfill(input: Readonly<{
  definition: ExchangeDefinition
  instruments: readonly InstrumentMeta[]
  activeSpot: readonly string[]
  states: readonly TradeBackfillState[]
}>): boolean {
  const supportedDerivative = input.instruments
    .filter((instrument) => instrument.marketKind === 'derivative')
    .map((instrument) => instrument.nativeInstrumentId)
  const derivativeFills = input.definition.sync.endpoints.fills.filter((endpoint) => endpoint.marketKind === 'derivative')
  const derivativePerSymbol = derivativeFills.some((endpoint) => endpoint.needsInstrument === true)
  if (derivativePerSymbol) {
    for (const symbol of supportedDerivative) {
      const state = input.states.find((item) => item.marketKind === 'derivative' && item.symbolKey === symbol)
      if (state === undefined || state.completedAt === null) return true
    }
  } else if (derivativeFills.length > 0) {
    // 账户级成交流（如 OKX fills-history，needsInstrument=false）不按 symbol 抓取：单一 '*' 完成标记。
    const star = input.states.find((item) => item.marketKind === 'derivative' && item.symbolKey === '*')
    if (star === undefined || star.completedAt === null) return true
  }
  const spot = input.definition.sync.tradeWindows.spot
  if (spot.mode === 'documented-floor') {
    const state = input.states.find((item) => item.marketKind === 'spot' && item.symbolKey === '*')
    return state === undefined || state.completedAt === null
  }
  if (input.activeSpot.length === 0) {
    const star = input.states.find((item) => item.marketKind === 'spot' && item.symbolKey === '*')
    return star === undefined || star.completedAt === null
  }
  return input.activeSpot.some((symbol) => {
    const state = input.states.find((item) => item.marketKind === 'spot' && item.symbolKey === symbol)
    return state === undefined || state.completedAt === null
  })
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
  /** 同连接最新快照的 markPrice（不新增外部请求）；缺失不填 0，由重建写 unavailable+missing-field。 */
  marks?: readonly ReconstructionMark[]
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
  const incomeCursorText = ledger.readCursor(connectionId, exchangeId, 'income')?.cursor ?? null
  const incomeCursorRaw = incomeCursorText === null ? Number.NaN : Date.parse(incomeCursorText)
  const incomeCursorMs = Number.isFinite(incomeCursorRaw) ? incomeCursorRaw : null

  const derivativeFetchStartMs = input.mode === 'incremental' && cursorMs !== null
    ? Math.max(derivativeStartMs, cursorMs - INCREMENTAL_OVERLAP_MS)
    : derivativeStartMs

  const storedSpot = ledger.listExecutions(connectionId).filter((item) => item.marketKind === 'spot')
  const storedDerivative = ledger.listExecutions(connectionId).filter((item) => item.marketKind === 'derivative')
  const supportedSpot = new Set(input.instruments
    .filter((instrument) => instrument.marketKind === 'spot').map((instrument) => instrument.nativeInstrumentId))
  const supportedDerivative = new Set(input.instruments
    .filter((instrument) => instrument.marketKind === 'derivative').map((instrument) => instrument.nativeInstrumentId))
  const activeSpot = new Set<string>([
    ...(input.activeSymbols?.spot ?? []),
    ...storedSpot.map((item) => item.nativeInstrumentId)
  ].filter((symbol) => supportedSpot.has(symbol)))
  const activeDerivative = new Set<string>([
    ...(input.activeSymbols?.derivative ?? []),
    ...storedDerivative.map((item) => item.nativeInstrumentId),
    // 同连接 derivative 收入记录出现的 symbol 也算已知：优先回补，收入才能尽快归属。
    ...ledger.listIncomeEntries(connectionId).flatMap((item) =>
      item.marketKind === 'derivative' && item.nativeInstrumentId !== null ? [item.nativeInstrumentId] : [])
  ].filter((symbol) => supportedDerivative.has(symbol)))

  // 合约队列：只对按 symbol 抓取的端点（needsInstrument=true）分批推进；
  // 账户级成交流（needsInstrument=false）一次抓取覆盖全部合约，用单一 '*' 完成标记。
  const derivativePerSymbol = definitionEndpointsNeedsInstrument(definition)
  let derivativeSymbolsForFetch: readonly string[]
  if (input.mode === 'incremental') {
    derivativeSymbolsForFetch = [...activeDerivative].sort()
  } else if (!derivativePerSymbol) {
    if (input.mode === 'resync') {
      const previous = ledger.readBackfillStates(connectionId, 'derivative')
        .find((state) => state.symbolKey === '*')
      ledger.writeBackfillState({
        connectionId, exchangeId, marketKind: 'derivative', symbolKey: '*',
        earliestTradeId: previous?.earliestTradeId ?? null, earliestAt: previous?.earliestAt ?? null,
        resumeTradeId: null, completedAt: null, updatedAt: input.nowIso
      })
    }
    derivativeSymbolsForFetch = []
  } else {
    let states = ledger.readBackfillStates(connectionId, 'derivative')
    if (input.mode === 'resync') {
      // 显式 resync 重置合约完成位，按批重新覆盖全部受支持 symbol。
      for (const symbol of [...supportedDerivative].sort()) {
        const previous = states.find((state) => state.symbolKey === symbol)
        ledger.writeBackfillState({
          connectionId, exchangeId, marketKind: 'derivative', symbolKey: symbol,
          earliestTradeId: previous?.earliestTradeId ?? null, earliestAt: previous?.earliestAt ?? null,
          resumeTradeId: null, completedAt: null, updatedAt: input.nowIso
        })
      }
      states = ledger.readBackfillStates(connectionId, 'derivative')
    }
    const completed = new Set(states.filter((state) => state.completedAt !== null).map((state) => state.symbolKey))
    // 活跃/账本已知/当前持仓的合约 symbol 先行，其余 metadata 标的按稳定顺序随后；
    // 让用户现有持仓与成交立即重建，不必等字母序队列轮到。
    const orderedDerivative = [
      ...[...activeDerivative].filter((symbol) => supportedDerivative.has(symbol)).sort(),
      ...[...supportedDerivative].filter((symbol) => !activeDerivative.has(symbol)).sort()
    ]
    let pending = orderedDerivative.filter((symbol) => !completed.has(symbol))
    if (pending.length === 0 && supportedDerivative.size > 0) {
      // 上一轮已覆盖全部合约 symbol：开始新一轮（重新按批推进），不改动已落库的成交。
      for (const symbol of [...supportedDerivative].sort()) {
        const previous = states.find((state) => state.symbolKey === symbol)
        ledger.writeBackfillState({
          connectionId, exchangeId, marketKind: 'derivative', symbolKey: symbol,
          earliestTradeId: previous?.earliestTradeId ?? null, earliestAt: previous?.earliestAt ?? null,
          resumeTradeId: null, completedAt: null, updatedAt: input.nowIso
        })
      }
      states = ledger.readBackfillStates(connectionId, 'derivative')
      pending = orderedDerivative
    }
    derivativeSymbolsForFetch = pending.slice(0, DERIVATIVE_SYMBOLS_PER_RUN)
  }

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
      // 首次/显式重同步从 fromId=0 起；中途失败/预算用尽保存 resume_trade_id，下一轮从续跑游标继续；
      // 已 completed 的 symbol 在 backfill 轮次中跳过，直到全部完成后才切 incremental。
      let states = ledger.readBackfillStates(connectionId, 'spot')
      if (input.mode === 'resync') {
        for (const symbol of [...activeSpot].sort()) {
          const previous = states.find((state) => state.symbolKey === symbol)
          ledger.writeBackfillState({
            connectionId, exchangeId, marketKind: 'spot', symbolKey: symbol,
            earliestTradeId: previous?.earliestTradeId ?? null, earliestAt: previous?.earliestAt ?? null,
            resumeTradeId: '0', completedAt: null, updatedAt: input.nowIso
          })
        }
        states = ledger.readBackfillStates(connectionId, 'spot')
      }
      spotSymbols = [...activeSpot].sort().flatMap((symbol) => {
        const state = states.find((item) => item.symbolKey === symbol)
        if (input.mode === 'backfill' && state?.completedAt !== null && state?.completedAt !== undefined) {
          return []
        }
        return [{
          symbol,
          window: null,
          initialCursor: input.mode === 'resync' ? '0' : state?.resumeTradeId ?? '0'
        }]
      })
    }
  }

  const runId = `run_${randomUUID()}`
  ledger.startSyncRun({
    runId, connectionId, exchangeId, kind: input.mode, status: 'running', startedAt: input.nowIso,
    finishedAt: null, counts: { fetched: 0, inserted: 0, duplicates: 0 }, failureReasonCode: null
  })

  const persistSpotBackfill = (
    ok: boolean,
    fetchedExecutions: readonly ExecutionRecord[],
    skippedSpotSymbols: ReadonlySet<string> = new Set()
  ): void => {
    if (input.mode === 'incremental') return
    const allSpot = ledger.listExecutions(connectionId).filter((item) => item.marketKind === 'spot')
    const states = ledger.readBackfillStates(connectionId, 'spot')
    if (spotConfig.mode === 'documented-floor') {
      const sorted = allSpot.slice().sort((left, right) => left.occurredAt.localeCompare(right.occurredAt))
      const previous = states.find((item) => item.symbolKey === '*')
      ledger.writeBackfillState({
        connectionId, exchangeId, marketKind: 'spot', symbolKey: '*',
        earliestTradeId: sorted[0]?.exchangeRecordId ?? previous?.earliestTradeId ?? null,
        earliestAt: sorted[0]?.occurredAt ?? previous?.earliestAt ?? null,
        resumeTradeId: null, completedAt: ok ? input.nowIso : null, updatedAt: input.nowIso
      })
      return
    }
    const symbols = activeSpot.size === 0 ? [] : [...activeSpot].sort()
    if (symbols.length === 0) {
      const previousStar = states.find((item) => item.symbolKey === '*')
      ledger.writeBackfillState({
        connectionId, exchangeId, marketKind: 'spot', symbolKey: '*',
        earliestTradeId: null, earliestAt: previousStar?.earliestAt ?? null,
        resumeTradeId: null, completedAt: ok ? input.nowIso : null, updatedAt: input.nowIso
      })
      return
    }
    const spotFetches = new Map((spotSymbols ?? []).map((item) => [item.symbol, item.initialCursor ?? '0']))
    for (const symbol of symbols) {
      if (!spotFetches.has(symbol)) continue
      const rows = allSpot.filter((item) => item.nativeInstrumentId === symbol)
      const sorted = rows.slice().sort((left, right) => left.occurredAt.localeCompare(right.occurredAt))
      const previous = states.find((item) => item.symbolKey === symbol)
      // 续跑游标只按本轮该 symbol 的取数进度前进（起始游标 + 本轮实际返回的成交），
      // 绝不读账本全量最大 id：账本里可能已有更近期的记录，否则会跳过中间未取的历史段。
      const skipped = skippedSpotSymbols.has(symbol)
      const startCursor = spotFetches.get(symbol) ?? '0'
      let maxFetchedId: number | null = null
      for (const row of fetchedExecutions) {
        if (row.marketKind !== 'spot' || row.nativeInstrumentId !== symbol) continue
        if (row.exchangeRecordId === null || !/^\d+$/u.test(row.exchangeRecordId)) continue
        const value = Number(row.exchangeRecordId)
        if (maxFetchedId === null || value > maxFetchedId) maxFetchedId = value
      }
      const startNumeric = /^\d+$/u.test(startCursor) ? Number(startCursor) : null
      const advanced = maxFetchedId !== null && (startNumeric === null || maxFetchedId >= startNumeric)
        ? String(maxFetchedId + 1)
        : startCursor
      const resumeTradeId = ok || skipped ? null : advanced
      ledger.writeBackfillState({
        connectionId, exchangeId, marketKind: 'spot', symbolKey: symbol,
        earliestTradeId: sorted[0]?.exchangeRecordId ?? previous?.earliestTradeId ?? null,
        earliestAt: sorted[0]?.occurredAt ?? previous?.earliestAt ?? null,
        resumeTradeId, completedAt: ok || skipped ? input.nowIso : null, updatedAt: input.nowIso
      })
    }
    // 不再属于当前活跃/已知集合的旧断点行（如早期错误映射的 ETHARS 等）不删除，标记完成后忽略。
    const activeSymbols = new Set(symbols)
    for (const state of states) {
      if (state.symbolKey === '*' || activeSymbols.has(state.symbolKey) || state.completedAt !== null) continue
      ledger.writeBackfillState({
        ...state, resumeTradeId: null, completedAt: input.nowIso, updatedAt: input.nowIso
      })
    }
  }

  try {
    // 收入用自己的游标：首次/重同步抓完整窗口一次，之后只取 cursor−12h 起；成功才由下方推进。
    const incomeStartFrom = (windowStartMs: number): number => {
      const fullStart = input.mode === 'resync' || incomeCursorMs === null
        ? windowStartMs
        : Math.max(windowStartMs, incomeCursorMs - INCREMENTAL_OVERLAP_MS)
      return Math.min(validNow, fullStart)
    }
    const incomeAllStart = Math.min(derivativeStartMs, spotFetchWindow?.startMs ?? derivativeStartMs)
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
      incomeWindows: {
        derivative: { startMs: incomeStartFrom(derivativeStartMs), endMs: validNow },
        ...(spotFetchWindow === null
          ? {} : { spot: { startMs: incomeStartFrom(spotFetchWindow.startMs), endMs: validNow } }),
        all: { startMs: incomeStartFrom(incomeAllStart), endMs: validNow }
      },
      ...(spotSymbols === undefined ? {} : { spotSymbols }),
      derivativeSymbols: derivativeSymbolsForFetch,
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
      persistSpotBackfill(false, fetched.executions, new Set(
        fetched.skippedSymbols.filter((item) => item.marketKind === 'spot').map((item) => item.symbol)
      ))
      ledger.finishSyncRun(runId, 'failed', counts, input.nowIso, fetched.reasonCodes[0] ?? 'source-unreadable')
      return Object.freeze({
        runId, status: 'failed' as const, counts, reasonCodes: fetched.reasonCodes, applied: false,
        skippedSymbols: fetched.skippedSymbols,
        ...(fetched.failures[0] === undefined ? {} : { failure: fetched.failures[0] })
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
      ...(input.marks === undefined ? {} : { marks: input.marks }),
      now: input.nowIso
    })
    ledger.applyReconstruction({
      connectionId,
      exchangeId,
      windows: { spot: null, derivative: derivativeStartIso },
      result: reconstruction,
      appliedAt: input.nowIso
    })

    // 现货回补状态（覆盖说明的派生输入）：只记事实最早点、续跑游标与完成时刻，不编造。
    persistSpotBackfill(true, fetched.executions, new Set(
      fetched.skippedSymbols.filter((item) => item.marketKind === 'spot').map((item) => item.symbol)
    ))
    if (input.mode !== 'incremental') {
      const derivativeExecutions = executions.filter((item) => item.marketKind === 'derivative')
      if (!derivativePerSymbol) {
        const rows = derivativeExecutions
          .slice().sort((left, right) => left.occurredAt.localeCompare(right.occurredAt))
        const previous = ledger.readBackfillStates(connectionId, 'derivative')
          .find((state) => state.symbolKey === '*')
        ledger.writeBackfillState({
          connectionId, exchangeId, marketKind: 'derivative', symbolKey: '*',
          earliestTradeId: rows[0]?.exchangeRecordId ?? previous?.earliestTradeId ?? null,
          earliestAt: rows[0]?.occurredAt ?? previous?.earliestAt ?? null,
          resumeTradeId: null,
          completedAt: input.nowIso,
          updatedAt: input.nowIso
        })
      } else {
        for (const symbol of derivativeSymbolsForFetch) {
          const rows = derivativeExecutions.filter((item) => item.nativeInstrumentId === symbol)
            .slice().sort((left, right) => left.occurredAt.localeCompare(right.occurredAt))
          const previous = ledger.readBackfillStates(connectionId, 'derivative')
            .find((state) => state.symbolKey === symbol)
          ledger.writeBackfillState({
            connectionId, exchangeId, marketKind: 'derivative', symbolKey: symbol,
            earliestTradeId: rows[0]?.exchangeRecordId ?? previous?.earliestTradeId ?? null,
            earliestAt: rows[0]?.occurredAt ?? previous?.earliestAt ?? null,
            resumeTradeId: null,
            completedAt: input.nowIso,
            updatedAt: input.nowIso
          })
        }
      }
    }

    ledger.writeCursor({
      connectionId, exchangeId, stream: 'trades', cursor: input.nowIso, updatedAt: input.nowIso
    })
    ledger.writeCursor({
      connectionId, exchangeId, stream: 'income', cursor: input.nowIso, updatedAt: input.nowIso
    })
    ledger.finishSyncRun(runId, 'succeeded', counts, input.nowIso, null)
    return Object.freeze({
      runId, status: 'succeeded' as const, counts, reasonCodes: [], applied: true,
      skippedSymbols: fetched.skippedSymbols
    })
  } catch {
    ledger.finishSyncRun(runId, 'failed', { fetched: 0, inserted: 0, duplicates: 0 }, input.nowIso, 'source-unreadable')
    return Object.freeze({
      runId, status: 'failed' as const,
      counts: { fetched: 0, inserted: 0, duplicates: 0 },
      reasonCodes: ['source-unreadable' as const], applied: false, skippedSymbols: []
    })
  }
}
