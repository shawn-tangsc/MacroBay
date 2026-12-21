import type {
  MacroHistoryAsOfRequest,
  MacroHistoryAsOfResult
} from '@capabilities/briefing'
import type { MacroMarketSnapshot } from '@capabilities/market-watch'

import type { MacroRatesSnapshot } from '../macro-rates/macroRatesSnapshotQuery'
import type { PolicyPathContextRead } from '../policy-path/policyPathQueryService'

/**
 * 宏观/政策读口（2026-12-21 §4.1.19 ①：从产品 `public-query/publicQueryService.ts` 迁入）。
 *
 * 三类晚绑定读口在这里统一成一个可导出的对象：市场快照、FRED 日频读数、历史 as-of 读数、
 * 政策路径。装配根仍按原调用顺序 `set...Query`，读口只是把闭包从产品挪回它的数据 owner。
 *
 * 失败语义与旧实现逐字一致（不是重新设计）：
 * - 同步快照/历史读口未接线或抛错 → `undefined`（调用方记成不可用，不许当空数据）；
 * - 政策路径未接线或抛错 → `{ state: 'unavailable' }`。
 */
export type MacroSnapshotQuery = Readonly<{ snapshot: () => MacroMarketSnapshot }>
export type MacroRatesSnapshotReader = Readonly<{ snapshot: () => MacroRatesSnapshot }>
export type MacroHistoryAsOfQuery = Readonly<{
  read: (input: MacroHistoryAsOfRequest) => MacroHistoryAsOfResult
}>
export type PolicyPathContextQuery = Readonly<{
  read: (input: { asOf: string }) => Promise<PolicyPathContextRead>
}>

export type MacroReadPortInput = Readonly<{
  macroMarketSnapshotQuery?: MacroSnapshotQuery
  macroRatesSnapshotQuery?: MacroRatesSnapshotReader
  macroHistoryAsOfQuery?: MacroHistoryAsOfQuery
  policyPathContextQuery?: PolicyPathContextQuery
}>

export type MacroReadPort = Readonly<{
  queryMacroMarketSnapshot: () => MacroMarketSnapshot | undefined
  setMacroMarketSnapshotQuery: (query: MacroSnapshotQuery | undefined) => void
  queryMacroRatesSnapshot: () => MacroRatesSnapshot | undefined
  setMacroRatesSnapshotQuery: (query: MacroRatesSnapshotReader | undefined) => void
  queryMacroHistoryAsOf: (input: MacroHistoryAsOfRequest) => MacroHistoryAsOfResult | undefined
  setMacroHistoryAsOfQuery: (query: MacroHistoryAsOfQuery | undefined) => void
  queryPolicyPath: (input: { asOf: string }) => Promise<PolicyPathContextRead>
  setPolicyPathQuery: (query: PolicyPathContextQuery | undefined) => void
}>

export function createMacroReadPort(input: MacroReadPortInput = {}): MacroReadPort {
  let macroMarketSnapshotQuery = input.macroMarketSnapshotQuery
  let macroRatesSnapshotQuery = input.macroRatesSnapshotQuery
  let macroHistoryAsOfQuery = input.macroHistoryAsOfQuery
  let policyPathContextQuery = input.policyPathContextQuery
  return Object.freeze({
    // Fail closed to `undefined`: an unwired or throwing snapshot leaves the domain unavailable,
    // never empty — "no data" and "no answer" are different facts.
    queryMacroMarketSnapshot() {
      try {
        return macroMarketSnapshotQuery?.snapshot()
      } catch {
        return undefined
      }
    },
    setMacroMarketSnapshotQuery(query) {
      macroMarketSnapshotQuery = query ?? undefined
    },
    queryMacroRatesSnapshot() {
      try {
        return macroRatesSnapshotQuery?.snapshot()
      } catch {
        return undefined
      }
    },
    setMacroRatesSnapshotQuery(query) {
      macroRatesSnapshotQuery = query ?? undefined
    },
    queryMacroHistoryAsOf(request) {
      try {
        return macroHistoryAsOfQuery?.read(request)
      } catch {
        return undefined
      }
    },
    setMacroHistoryAsOfQuery(query) {
      macroHistoryAsOfQuery = query ?? undefined
    },
    async queryPolicyPath(request) {
      if (!policyPathContextQuery) return { state: 'unavailable' as const }
      try {
        return await policyPathContextQuery.read(request)
      } catch {
        return { state: 'unavailable' as const }
      }
    },
    setPolicyPathQuery(query) {
      policyPathContextQuery = query ?? undefined
    }
  })
}
