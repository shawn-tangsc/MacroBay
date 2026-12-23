/**
 * 未归属收入读侧口径：逐 symbol 合约回补尚未完成的收入属「待回补」，不是最终未归属。
 * 只有该 symbol 的回补完成并重建后仍无匹配交易，才作为真实未归属返回。
 */
import type { ExchangeDefinition } from '../contracts/exchangeDefinition'
import type { UnassignedIncomeEntry } from '../contracts/tradeLedger'
import type { TradeLedgerStore } from './tradeLedgerStore'

type LedgerSlice = Pick<TradeLedgerStore, 'readUnassignedIncome' | 'readBackfillStates'>

export function createUnassignedIncomeReader(input: Readonly<{
  ledger: LedgerSlice
  definitionOf: (exchangeId: string) => ExchangeDefinition | null
}>): (connectionId: string, exchangeId: string) => readonly UnassignedIncomeEntry[] {
  return (connectionId, exchangeId) => {
    const definition = input.definitionOf(exchangeId)
    const entries = input.ledger.readUnassignedIncome(connectionId)
    const perSymbol = definition !== null && definition.sync.endpoints.fills.some(
      (endpoint) => endpoint.marketKind === 'derivative' && endpoint.needsInstrument === true)
    if (!perSymbol) return entries
    const states = input.ledger.readBackfillStates(connectionId, 'derivative')
    const completed = new Set(states.filter((state) => state.completedAt !== null).map((state) => state.symbolKey))
    return entries.filter((entry) => entry.marketKind !== 'derivative' || entry.nativeInstrumentId === null
      || completed.has(entry.nativeInstrumentId))
  }
}
