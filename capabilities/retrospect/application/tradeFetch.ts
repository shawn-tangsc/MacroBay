/**
 * 成交流水与收入账单的只读分页抓取（B3-2 审核补记）：
 * - 端点、分页、可回溯窗口与解析器都来自 `ExchangeDefinition`，本文件不写交易所或市场常量；
 * - 单连接串行节流 + 429/418 有限退避；
 * - 币安现货按活跃 symbol 用 fromId 续页（可回溯到接口最早），OKX 现货按 documentedFloor 整窗分页；
 * - 任何端点失败/坏响应/超出页预算都汇总为闭集原因码，交给同步服务决定是否重建（失败不覆盖旧账本）。
 */
import type { ExchangeDefinition, InstrumentMeta, ReadOnlyEndpoint } from '../contracts/exchangeDefinition'
import type { TradeParseContext } from '../contracts/tradeParsing'
import type { ReasonCode } from '../contracts/states'
import type {
  ExecutionRecord, IncomeRecord, RawRecord, RawRecordSource
} from '../contracts/tradeLedger'
import { digest } from '../domain/tradeDecimal'
import { callReadEndpoint, type EndpointCallResult } from './exchangeProbe'

const MAX_PAGES_PER_WINDOW = 50

export type TradeFetchWindow = Readonly<{ startMs: number; endMs: number }>
export type SpotSymbolFetch = Readonly<{
  symbol: string
  /** null = 不带时间参数，用 fromId 从 initialCursor 向历史最早续页（币安现货 long backfill）。 */
  window: TradeFetchWindow | null
  initialCursor?: string
}>

export type TradeFetchInput = Readonly<{
  definition: ExchangeDefinition
  connectionId: string
  credentials: Readonly<Record<string, string>>
  fetchImpl: typeof fetch
  nowIso: string
  nowMs: number
  windows: Readonly<{ spot: TradeFetchWindow | null; derivative: TradeFetchWindow }>
  /** 收入账单的独立时间窗（按自己的游标推进，避免每轮重拉完整窗口）；缺省沿用 fills 窗口。 */
  incomeWindows?: Readonly<{
    spot?: TradeFetchWindow
    derivative?: TradeFetchWindow
    all?: TradeFetchWindow
  }>
  spotSymbols?: readonly SpotSymbolFetch[]
  /** 增量时只查活跃合约标的；缺省做全量（回补/重同步有预算与限流）。 */
  derivativeSymbols?: readonly string[]
  instruments: readonly InstrumentMeta[]
  source: RawRecordSource
  sleep?: (ms: number) => Promise<void>
  /** 每次实际请求时取签名时间戳（默认 Date.now）；窗口时间仍用 nowMs，避免长批次请求超过 recvWindow。 */
  requestNowMs?: () => number
}>

export type SkippedSymbol = Readonly<{
  marketKind: 'spot' | 'derivative'
  symbol: string
  reason: 'unsupported-symbol'
}>

export type TradeFetchFailure = Readonly<{
  endpointId: string
  symbol: string | null
  exchangeCode: string | null
  reason: ReasonCode
}>

export type TradeFetchResult = Readonly<{
  ok: boolean
  reasonCodes: readonly ReasonCode[]
  rawRecords: readonly RawRecord[]
  executions: readonly ExecutionRecord[]
  incomes: readonly IncomeRecord[]
  /** 交易所明确拒绝的标的（unsupported-symbol）：该标的本轮跳过但不拖垮整批回补。 */
  skippedSymbols: readonly SkippedSymbol[]
  /** 失败请求定位信息（首个失败；不含响应正文与凭据）。 */
  failures: readonly TradeFetchFailure[]
}>

type PageContext = Readonly<{
  definition: ExchangeDefinition
  endpoint: ReadOnlyEndpoint
  credentials: Readonly<Record<string, string>>
  fetchImpl: typeof fetch
  nowMs: number
  nativeInstrumentId?: string
  request: (endpoint: ReadOnlyEndpoint, nativeInstrumentId: string | undefined,
    query: Readonly<Record<string, string>>) => Promise<EndpointCallResult>
}>

type RawPageFailure = Readonly<{
  failure: ReasonCode
  endpointId: string
  symbol: string | null
  exchangeCode: string | null
}>
type RawPage = Readonly<{ raw: unknown }> | RawPageFailure

function tradeFailureReason(definition: ExchangeDefinition, result: EndpointCallResult): ReasonCode {
  if (result.ok) return 'unknown'
  const mapped = result.exchangeCode === null ? undefined : definition.errorMapping.tradeCodes?.[result.exchangeCode]
  if (mapped !== undefined) return mapped
  if (result.failure === 'unknown') {
    return result.exchangeCode === null ? 'source-unreadable' : 'invalid-request'
  }
  return result.failure
}

function queryFor(
  endpoint: ReadOnlyEndpoint, window: TradeFetchWindow | null, cursor: string | null, pageIndex: number
): Record<string, string> {
  const paging = endpoint.paging
  if (paging === undefined) return {}
  const query: Record<string, string> = {}
  const useWindow = window !== null && !(cursor !== null && paging.windowOnlyFirstPage === true)
  if (window !== null && useWindow) {
    if (paging.startParam !== undefined) query[paging.startParam] = String(window.startMs)
    if (paging.endParam !== undefined) query[paging.endParam] = String(window.endMs)
  }
  query[paging.limitParam] = String(paging.limit)
  if (paging.pageParam !== undefined) query[paging.pageParam] = String((paging.pageStart ?? 1) + pageIndex)
  else if (paging.cursorParam !== undefined && cursor !== null) query[paging.cursorParam] = cursor
  return query
}

function rawEntries(raw: unknown): readonly unknown[] | null {
  if (Array.isArray(raw)) return raw
  if (typeof raw === 'object' && raw !== null) {
    const data = (raw as Record<string, unknown>).data
    if (Array.isArray(data)) return data
  }
  return null
}

async function fetchPagesInWindow(
  context: PageContext, window: TradeFetchWindow | null, initialCursor: string | undefined
): Promise<readonly RawPage[]> {
  const paging = context.endpoint.paging
  const pages: RawPage[] = []
  const seenCursors = new Set<string>()
  let cursor = initialCursor !== undefined && initialCursor !== '' ? initialCursor : null
  if (cursor !== null) seenCursors.add(cursor)
  for (let pageIndex = 0; pageIndex < MAX_PAGES_PER_WINDOW; pageIndex += 1) {
    const query = queryFor(context.endpoint, window, cursor, pageIndex)
    const result = await context.request(context.endpoint, context.nativeInstrumentId, query)
    if (!result.ok) {
      return [...pages, {
        failure: tradeFailureReason(context.definition, result),
        endpointId: context.endpoint.id,
        symbol: context.nativeInstrumentId ?? null,
        exchangeCode: result.exchangeCode
      }]
    }
    pages.push({ raw: result.raw })
    if (paging === undefined) return pages
    const entries = rawEntries(result.raw)
    if (entries === null) {
      return [...pages, {
        failure: 'source-unreadable' as const, endpointId: context.endpoint.id,
        symbol: context.nativeInstrumentId ?? null, exchangeCode: null
      }]
    }
    if (entries.length < paging.limit) return pages
    if (paging.pageParam !== undefined) continue
    const next = paging.nextCursor?.(result.raw) ?? null
    if (next === null) return pages
    if (seenCursors.has(next)) {
      return [...pages, {
        failure: 'source-unreadable' as const, endpointId: context.endpoint.id,
        symbol: context.nativeInstrumentId ?? null, exchangeCode: null
      }]
    }
    seenCursors.add(next)
    cursor = next
  }
  return [...pages, {
    failure: 'history-window-truncated' as const, endpointId: context.endpoint.id,
    symbol: context.nativeInstrumentId ?? null, exchangeCode: null
  }]
}

/** 时间窗超过单次上限（如币安现货 myTrades 要求 <24h）时按窗口上限切块，每块独立分页。 */
async function fetchEndpointPages(
  context: PageContext, window: TradeFetchWindow | null, initialCursor?: string
): Promise<readonly RawPage[]> {
  const maxWindowMs = context.endpoint.paging?.maxWindowMs
  if (window === null || maxWindowMs === undefined || window.endMs - window.startMs <= maxWindowMs) {
    return fetchPagesInWindow(context, window, initialCursor)
  }
  const pages: RawPage[] = []
  for (let start = window.startMs; start < window.endMs; start += maxWindowMs) {
    const end = Math.min(window.endMs, start + maxWindowMs)
    const chunkPages = await fetchPagesInWindow(context, { startMs: start, endMs: end }, undefined)
    pages.push(...chunkPages)
    const last = chunkPages[chunkPages.length - 1]
    if (last !== undefined && 'failure' in last) return pages
  }
  return pages
}

function recordKeyOf(exchangeRecordId: string | null, payload: unknown): string {
  return exchangeRecordId ?? `content:${digest([JSON.stringify(payload ?? null)])}`
}

export async function fetchTradeData(input: TradeFetchInput): Promise<TradeFetchResult> {
  const { definition, connectionId, nowMs } = input
  const sleep = input.sleep ?? ((ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms) }))
  const reasons = new Set<ReasonCode>()
  const rawRecords: RawRecord[] = []
  const executions: ExecutionRecord[] = []
  const incomes: IncomeRecord[] = []
  const skippedSymbols: SkippedSymbol[] = []
  const failures: TradeFetchFailure[] = []
  const rate = definition.rateLimit
  const minIntervalMs = rate.requestsPerWindow > 0 ? rate.windowMs / rate.requestsPerWindow : 0
  let nextAllowedAt = 0
  let totalRequests = 0
  const MAX_REQUESTS_PER_RUN = 500

  const request: PageContext['request'] = async (endpoint, nativeInstrumentId, query) => {
    let attempt = 0
    let last: EndpointCallResult | null = null
    for (;;) {
      if (totalRequests >= MAX_REQUESTS_PER_RUN) {
        return Object.freeze({ ok: false, failure: 'rate-limited' as const, permissionDenied: false, exchangeCode: null, status: null })
      }
      const wait = nextAllowedAt - Date.now()
      if (wait > 0) await sleep(wait)
      nextAllowedAt = Date.now() + minIntervalMs
      totalRequests += 1
      const requestNow = (input.requestNowMs ?? (() => Date.now()))()
      const result = await callReadEndpoint({
        definition,
        endpoint,
        credentials: input.credentials,
        nowMs: Number.isFinite(requestNow) ? requestNow : nowMs,
        fetchImpl: input.fetchImpl,
        afterCredentialProbe: true,
        ...(nativeInstrumentId === undefined ? {} : { nativeInstrumentId }),
        ...(Object.keys(query).length === 0 ? {} : { query })
      })
      last = result
      if (result.ok || result.failure !== 'rate-limited') return result
      const backoff = rate.backoffMs[attempt]
      if (backoff === undefined) return result
      attempt += 1
      await sleep(backoff)
    }
    // 循环只在 return 或 throw 时结束；此处只为类型收窄。
    return last ?? Object.freeze({ ok: false, failure: 'rate-limited' as const, permissionDenied: false, exchangeCode: null, status: null })
  }

  const pageContext = (endpoint: ReadOnlyEndpoint, nativeInstrumentId?: string): PageContext => ({
    definition, endpoint, credentials: input.credentials, fetchImpl: input.fetchImpl, nowMs,
    ...(nativeInstrumentId === undefined ? {} : { nativeInstrumentId }), request
  })

  const consumeFills = async (
    endpoint: ReadOnlyEndpoint, window: TradeFetchWindow | null, nativeInstrumentId?: string, initialCursor?: string
  ): Promise<void> => {
    const context: TradeParseContext = {
      connectionId, exchangeId: definition.exchangeId,
      accountScope: endpoint.accountScope ?? null, marketKind: endpoint.marketKind ?? null,
      instruments: input.instruments
    }
    const pages = await fetchEndpointPages(pageContext(endpoint, nativeInstrumentId), window, initialCursor)
    for (const page of pages) {
      if ('failure' in page) {
        if (page.failure === 'unsupported-symbol' && nativeInstrumentId !== undefined
          && (context.marketKind === 'spot' || context.marketKind === 'derivative')) {
          skippedSymbols.push({ marketKind: context.marketKind, symbol: nativeInstrumentId, reason: 'unsupported-symbol' })
        } else {
          reasons.add(page.failure)
          failures.push(Object.freeze({
            endpointId: page.endpointId, symbol: page.symbol, exchangeCode: page.exchangeCode, reason: page.failure
          }))
        }
        break
      }
      let drafts
      try {
        drafts = definition.tradeData.parseFills(page.raw, context)
      } catch {
        reasons.add('source-unreadable')
        failures.push(Object.freeze({
          endpointId: endpoint.id, symbol: nativeInstrumentId ?? null, exchangeCode: null,
          reason: 'source-unreadable' as const
        }))
        break
      }
      for (const draft of drafts) {
        const rawRecordKey = recordKeyOf(draft.exchangeRecordId, draft.payload)
        rawRecords.push(Object.freeze({
          connectionId, exchangeId: definition.exchangeId, recordType: 'execution' as const,
          recordKey: rawRecordKey, exchangeRecordId: draft.exchangeRecordId, occurredAt: draft.occurredAt,
          fetchedAt: input.nowIso, source: input.source, payload: draft.payload
        }))
        executions.push(Object.freeze({
          executionId: `${connectionId}:${definition.exchangeId}:execution:${rawRecordKey}`,
          connectionId, exchangeId: definition.exchangeId, exchangeRecordId: draft.exchangeRecordId,
          rawRecordKey, accountScope: draft.accountScope, marketKind: draft.marketKind,
          nativeInstrumentId: draft.nativeInstrumentId, instrumentId: draft.instrumentId,
          quoteAsset: draft.quoteAsset, side: draft.side, positionSide: draft.positionSide,
          baseQuantity: draft.baseQuantity, nativeQuantity: draft.nativeQuantity,
          nativeQuantityUnit: draft.nativeQuantityUnit, contractSize: draft.contractSize,
          price: draft.price, quoteQuantity: draft.quoteQuantity,
          fee: draft.fee, feeAsset: draft.feeAsset, feeType: draft.feeType,
          realizedPnl: draft.realizedPnl, realizedPnlAsset: draft.realizedPnlAsset,
          occurredAt: draft.occurredAt, source: input.source
        }))
      }
    }
  }

  const consumeIncome = async (endpoint: ReadOnlyEndpoint, window: TradeFetchWindow): Promise<void> => {
    const context: TradeParseContext = {
      connectionId, exchangeId: definition.exchangeId,
      accountScope: endpoint.accountScope ?? null, marketKind: endpoint.marketKind ?? null,
      instruments: input.instruments
    }
    const pages = await fetchEndpointPages(pageContext(endpoint), window, undefined)
    for (const page of pages) {
      if ('failure' in page) {
        reasons.add(page.failure)
        failures.push(Object.freeze({
          endpointId: page.endpointId, symbol: page.symbol, exchangeCode: page.exchangeCode, reason: page.failure
        }))
        break
      }
      let drafts
      try {
        drafts = definition.tradeData.parseIncome(page.raw, context)
      } catch {
        reasons.add('source-unreadable')
        failures.push(Object.freeze({
          endpointId: endpoint.id, symbol: null, exchangeCode: null, reason: 'source-unreadable' as const
        }))
        break
      }
      for (const draft of drafts) {
        const rawRecordKey = recordKeyOf(draft.exchangeRecordId, draft.payload)
        rawRecords.push(Object.freeze({
          connectionId, exchangeId: definition.exchangeId, recordType: 'income' as const,
          recordKey: rawRecordKey, exchangeRecordId: draft.exchangeRecordId, occurredAt: draft.occurredAt,
          fetchedAt: input.nowIso, source: input.source, payload: draft.payload
        }))
        incomes.push(Object.freeze({
          incomeId: `${connectionId}:${definition.exchangeId}:income:${rawRecordKey}`,
          connectionId, exchangeId: definition.exchangeId, exchangeRecordId: draft.exchangeRecordId,
          rawRecordKey, accountScope: draft.accountScope, marketKind: draft.marketKind,
          nativeInstrumentId: draft.nativeInstrumentId, instrumentId: draft.instrumentId,
          positionSide: draft.positionSide, entryType: draft.entryType, rawType: draft.rawType,
          amount: draft.amount, asset: draft.asset, occurredAt: draft.occurredAt, source: input.source
        }))
      }
    }
  }

  const spotConfig = definition.sync.tradeWindows.spot
  for (const endpoint of definition.sync.endpoints.fills) {
    if (endpoint.marketKind === 'spot') {
      if (input.instruments.length === 0) { reasons.add('instrument-metadata-unavailable'); continue }
      if (endpoint.needsInstrument === true && spotConfig.perSymbol) {
        const symbols = input.spotSymbols ?? []
        for (const item of symbols) {
          await consumeFills(endpoint, item.window, item.symbol, item.initialCursor)
        }
        if (symbols.length === 0) continue
        continue
      }
      if (input.windows.spot === null) continue
      if (endpoint.needsInstrument === true) {
        for (const instrument of input.instruments.filter((item) => item.marketKind === 'spot')) {
          await consumeFills(endpoint, input.windows.spot, instrument.nativeInstrumentId)
        }
      } else {
        await consumeFills(endpoint, input.windows.spot)
      }
      continue
    }
    if (endpoint.marketKind === 'derivative') {
      if (input.instruments.length === 0) { reasons.add('instrument-metadata-unavailable'); continue }
      if (endpoint.needsInstrument === true) {
        const symbols = input.derivativeSymbols
          ?? input.instruments.filter((item) => item.marketKind === 'derivative').map((item) => item.nativeInstrumentId)
        for (const symbol of symbols) {
          await consumeFills(endpoint, input.windows.derivative, symbol)
        }
      } else {
        await consumeFills(endpoint, input.windows.derivative)
      }
      continue
    }
    await consumeFills(endpoint, input.windows.derivative)
  }

  const incomeWindow: TradeFetchWindow = {
    startMs: Math.min(
      input.windows.derivative.startMs,
      input.windows.spot === null ? input.windows.derivative.startMs : input.windows.spot.startMs
    ),
    endMs: Math.max(input.windows.derivative.endMs, input.windows.spot?.endMs ?? input.windows.derivative.endMs)
  }
  for (const endpoint of definition.sync.endpoints.income) {
    if (endpoint.marketKind === 'spot' && input.windows.spot === null) continue
    if (endpoint.marketKind === 'derivative') {
      await consumeIncome(endpoint, input.incomeWindows?.derivative ?? input.windows.derivative)
    } else if (endpoint.marketKind === 'spot') {
      await consumeIncome(endpoint, input.incomeWindows?.spot ?? input.windows.spot as TradeFetchWindow)
    } else {
      await consumeIncome(endpoint, input.incomeWindows?.all ?? incomeWindow)
    }
  }

  return Object.freeze({
    ok: reasons.size === 0,
    reasonCodes: Object.freeze([...reasons]),
    rawRecords: Object.freeze(rawRecords),
    executions: Object.freeze(executions),
    incomes: Object.freeze(incomes),
    skippedSymbols: Object.freeze(skippedSymbols),
    failures: Object.freeze(failures)
  })
}
