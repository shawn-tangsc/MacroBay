/**
 * 成交流水与收入账单的只读分页抓取（B3-2）。
 *
 * 端点、分页参数与解析器都来自 `ExchangeDefinition`；本文件不写交易所或市场常量。
 * 任何端点失败或坏响应汇总为闭集原因码，交给同步服务决定是否重建（失败不覆盖旧账本）。
 */
import type { ExchangeDefinition, InstrumentMeta, ReadOnlyEndpoint } from '../contracts/exchangeDefinition'
import type { TradeParseContext } from '../contracts/tradeParsing'
import type { ReasonCode } from '../contracts/states'
import type {
  ExecutionRecord, IncomeRecord, RawRecord, RawRecordSource
} from '../contracts/tradeLedger'
import { digest } from '../domain/tradeDecimal'
import { callReadEndpoint } from './exchangeProbe'

const MAX_PAGES = 50

export type TradeFetchResult = Readonly<{
  ok: boolean
  reasonCodes: readonly ReasonCode[]
  rawRecords: readonly RawRecord[]
  executions: readonly ExecutionRecord[]
  incomes: readonly IncomeRecord[]
}>

type PageContext = Readonly<{
  definition: ExchangeDefinition
  endpoint: ReadOnlyEndpoint
  credentials: Readonly<Record<string, string>>
  fetchImpl: typeof fetch
  nowIso: string
  nowMs: number
  windowStartMs: number
  windowEndMs: number
  instruments: readonly InstrumentMeta[]
  nativeInstrumentId?: string
}>

type RawPage = Readonly<{ raw: unknown }> | Readonly<{ failure: ReasonCode }>

function pageQuery(
  endpoint: ReadOnlyEndpoint, windowStartMs: number, windowEndMs: number,
  cursor: string | null, pageIndex: number
): Record<string, string> {
  const paging = endpoint.paging
  if (paging === undefined) return {}
  const query: Record<string, string> = {}
  const useWindow = !(cursor !== null && paging.windowOnlyFirstPage === true)
  if (paging.startParam !== undefined && useWindow) query[paging.startParam] = String(windowStartMs)
  if (paging.endParam !== undefined && useWindow) query[paging.endParam] = String(windowEndMs)
  query[paging.limitParam] = String(paging.limit)
  if (paging.pageParam !== undefined) query[paging.pageParam] = String((paging.pageStart ?? 1) + pageIndex)
  else if (paging.cursorParam !== undefined && cursor !== null) query[paging.cursorParam] = cursor
  return query
}

async function fetchEndpointPages(input: PageContext): Promise<readonly RawPage[]> {
  const paging = input.endpoint.paging
  const pages: RawPage[] = []
  const seenCursors = new Set<string>()
  let cursor: string | null = null
  for (let pageIndex = 0; pageIndex < MAX_PAGES; pageIndex += 1) {
    const query = pageQuery(input.endpoint, input.windowStartMs, input.windowEndMs, cursor, pageIndex)
    const result = await callReadEndpoint({
      definition: input.definition,
      endpoint: input.endpoint,
      credentials: input.credentials,
      nowMs: input.nowMs,
      fetchImpl: input.fetchImpl,
      afterCredentialProbe: true,
      ...(input.nativeInstrumentId === undefined ? {} : { nativeInstrumentId: input.nativeInstrumentId }),
      ...(Object.keys(query).length === 0 ? {} : { query })
    })
    if (!result.ok) return [...pages, { failure: result.failure as ReasonCode }]
    pages.push({ raw: result.raw })
    if (paging === undefined) return pages
    const entries = rawEntries(result.raw)
    if (entries === null) return [...pages, { failure: 'source-unreadable' as const }]
    if (entries.length < paging.limit) return pages
    if (paging.pageParam !== undefined) continue
    const next = paging.nextCursor?.(result.raw) ?? null
    if (next === null) return pages
    if (seenCursors.has(next)) return [...pages, { failure: 'unknown' as const }]
    seenCursors.add(next)
    cursor = next
  }
  return [...pages, { failure: 'unknown' as const }]
}

function rawEntries(raw: unknown): readonly unknown[] | null {
  if (Array.isArray(raw)) return raw
  if (typeof raw === 'object' && raw !== null) {
    const data = (raw as Record<string, unknown>).data
    if (Array.isArray(data)) return data
  }
  return null
}

function recordKeyOf(exchangeRecordId: string | null, payload: unknown): string {
  return exchangeRecordId ?? `content:${digest([JSON.stringify(payload ?? null)])}`
}

export async function fetchTradeData(input: Readonly<{
  definition: ExchangeDefinition
  connectionId: string
  credentials: Readonly<Record<string, string>>
  fetchImpl: typeof fetch
  nowIso: string
  nowMs: number
  windowStartMs: number
  windowEndMs: number
  instruments: readonly InstrumentMeta[]
  source: RawRecordSource
}>): Promise<TradeFetchResult> {
  const { definition, connectionId } = input
  const reasons = new Set<ReasonCode>()
  const rawRecords: RawRecord[] = []
  const executions: ExecutionRecord[] = []
  const incomes: IncomeRecord[] = []

  const consumeFills = async (endpoint: ReadOnlyEndpoint, nativeInstrumentId?: string): Promise<void> => {
    const context: TradeParseContext = {
      connectionId,
      exchangeId: definition.exchangeId,
      accountScope: endpoint.accountScope ?? null,
      marketKind: endpoint.marketKind ?? null,
      instruments: input.instruments
    }
    const pages = await fetchEndpointPages({
      definition, endpoint, credentials: input.credentials, fetchImpl: input.fetchImpl,
      nowIso: input.nowIso, nowMs: input.nowMs, windowStartMs: input.windowStartMs,
      windowEndMs: input.windowEndMs, instruments: input.instruments,
      ...(nativeInstrumentId === undefined ? {} : { nativeInstrumentId })
    })
    for (const page of pages) {
      if ('failure' in page) { reasons.add(page.failure); break }
      let drafts
      try {
        drafts = definition.tradeData.parseFills(page.raw, context)
      } catch {
        reasons.add('source-unreadable')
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
          baseQuantity: draft.baseQuantity, price: draft.price, quoteQuantity: draft.quoteQuantity,
          fee: draft.fee, feeAsset: draft.feeAsset, feeType: draft.feeType,
          realizedPnl: draft.realizedPnl, realizedPnlAsset: draft.realizedPnlAsset,
          occurredAt: draft.occurredAt, source: input.source
        }))
      }
    }
  }

  const consumeIncome = async (endpoint: ReadOnlyEndpoint): Promise<void> => {
    const context: TradeParseContext = {
      connectionId,
      exchangeId: definition.exchangeId,
      accountScope: endpoint.accountScope ?? null,
      marketKind: endpoint.marketKind ?? null,
      instruments: input.instruments
    }
    const pages = await fetchEndpointPages({
      definition, endpoint, credentials: input.credentials, fetchImpl: input.fetchImpl,
      nowIso: input.nowIso, nowMs: input.nowMs, windowStartMs: input.windowStartMs,
      windowEndMs: input.windowEndMs, instruments: input.instruments
    })
    for (const page of pages) {
      if ('failure' in page) { reasons.add(page.failure); break }
      let drafts
      try {
        drafts = definition.tradeData.parseIncome(page.raw, context)
      } catch {
        reasons.add('source-unreadable')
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

  for (const endpoint of definition.sync.endpoints.fills) {
    if (endpoint.marketKind !== undefined && input.instruments.length === 0) {
      reasons.add('instrument-metadata-unavailable')
      continue
    }
    if (endpoint.needsInstrument === true) {
      const relevant = input.instruments.filter((instrument) =>
        endpoint.marketKind === undefined || instrument.marketKind === endpoint.marketKind)
      if (relevant.length === 0) {
        reasons.add('instrument-metadata-unavailable')
        continue
      }
      for (const instrument of relevant) await consumeFills(endpoint, instrument.nativeInstrumentId)
    } else {
      await consumeFills(endpoint)
    }
  }
  for (const endpoint of definition.sync.endpoints.income) await consumeIncome(endpoint)

  return Object.freeze({
    ok: reasons.size === 0,
    reasonCodes: Object.freeze([...reasons]),
    rawRecords: Object.freeze(rawRecords),
    executions: Object.freeze(executions),
    incomes: Object.freeze(incomes)
  })
}
