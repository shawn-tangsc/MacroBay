import {
  createMacroReadPort,
  type MacroHistoryAsOfQuery,
  type MacroRatesSnapshotReader,
  type MacroSnapshotQuery,
  type PolicyPathContextQuery
} from './macroReadPort'
import type { AgentFact } from '@platform/ai/analysis-run/contracts/analysisEvidence'
import { MARKET_ANALYSIS_CONTEXT_CAVEATS, type AnalysisDomain } from '@capabilities/briefing/browser'
import { safeProject, safeQuery, type MarketAnalysisDomainObservation } from '@capabilities/shared-contracts'
import { projectMacroMarket } from './macroMarketFactProjection'
import { projectMacroRates } from './macroRatesFactProjection'
import { projectPolicyPath } from './policyPathFactProjection'
import type { PolicyPathReading } from '../policy-path/policyPathQueryService'

/**
 * macro-research 的进程内公开读口（manifest `readPorts` 指向这里）。
 *
 * 装配根在宏观/政策查询建成后绑定一次（`set*Query`）；未绑定时各口按旧实现的失败语义回答
 * 不可用（同步口 `undefined`、政策路径 `{ state: 'unavailable' }`），不伪造空数据。
 */
const macroReadPort = createMacroReadPort()
let boundPolicyPathQueryReader: Readonly<{
  read: (input: Readonly<{ asOf: string }>) => PolicyPathReading | undefined
}> | undefined

export type MacroResearchSourceWatchPort = Readonly<{
  onSourceEnabledChanged: (sourceId: string) => void | Promise<void>
  syncPolicyPathSchedules: () => Promise<void>
}>

let boundSourceWatch: MacroResearchSourceWatchPort | undefined

export function configureMacroResearchSourceWatchPort(port: MacroResearchSourceWatchPort | undefined): void {
  boundSourceWatch = port
}

export function setMacroResearchMarketSnapshotQuery(query: MacroSnapshotQuery | undefined): void {
  macroReadPort.setMacroMarketSnapshotQuery(query)
}

export function setMacroResearchRatesSnapshotQuery(query: MacroRatesSnapshotReader | undefined): void {
  macroReadPort.setMacroRatesSnapshotQuery(query)
}

export function setMacroResearchHistoryAsOfQuery(query: MacroHistoryAsOfQuery | undefined): void {
  macroReadPort.setMacroHistoryAsOfQuery(query)
}

export function setMacroResearchPolicyPathQuery(query: PolicyPathContextQuery | undefined): void {
  macroReadPort.setPolicyPathQuery(query)
}

/** briefing 的日报摘要要同步的 PolicyPathReading 读口；由装配根在政策查询服务建好后绑定。 */
export function setMacroResearchPolicyPathQueryReader(
  reader: Readonly<{ read: (input: Readonly<{ asOf: string }>) => PolicyPathReading | undefined }> | undefined
): void {
  boundPolicyPathQueryReader = reader
}

/** 整体解绑/重绑（用例清理用）；逐口绑定仍由上面的四个 setter 完成。 */
export function configureMacroResearchReadPorts(
  input: Readonly<{
    macroMarketSnapshotQuery?: MacroSnapshotQuery
    macroRatesSnapshotQuery?: MacroRatesSnapshotReader
    macroHistoryAsOfQuery?: MacroHistoryAsOfQuery
    policyPathContextQuery?: PolicyPathContextQuery
  }> | undefined
): void {
  macroReadPort.setMacroMarketSnapshotQuery(input?.macroMarketSnapshotQuery)
  macroReadPort.setMacroRatesSnapshotQuery(input?.macroRatesSnapshotQuery)
  macroReadPort.setMacroHistoryAsOfQuery(input?.macroHistoryAsOfQuery)
  macroReadPort.setPolicyPathQuery(input?.policyPathContextQuery)
}

export const macroResearchReadPorts = Object.freeze({
  queryMacroMarketSnapshot: macroReadPort.queryMacroMarketSnapshot,
  queryMacroRatesSnapshot: macroReadPort.queryMacroRatesSnapshot,
  queryMacroHistoryAsOf: macroReadPort.queryMacroHistoryAsOf,
  queryPolicyPath: macroReadPort.queryPolicyPath,
  projectMacroDomain,
  policyPathQuery: Object.freeze({
    read: (input: Readonly<{ asOf: string }>) => boundPolicyPathQueryReader?.read(input)
  }),
  sourceWatch: Object.freeze({
    onSourceEnabledChanged: (sourceId: string) => boundSourceWatch?.onSourceEnabledChanged(sourceId),
    syncPolicyPathSchedules: () => boundSourceWatch?.syncPolicyPathSchedules() ?? Promise.resolve()
  })
})

export type MacroDomainProjectionInput = Readonly<{
  asOf: string
  facts: AgentFact<AnalysisDomain>[]
  caveats: Set<string>
  observations: Partial<Record<AnalysisDomain, MarketAnalysisDomainObservation>>
}>

/**
 * 宏观非日历三路（美元/黄金、FRED 利率、政策路径）的域投影口。
 *
 * intelligence 不能反向 import macro-research；它经 `ports.readPorts.get('macro-research')`
 * 取本函数作为新闻快照的 `macroDomain` 注入口，把三路读数并入调用方的 facts/caveats/observations。
 */
export async function projectMacroDomain(input: MacroDomainProjectionInput): Promise<void> {
  const { asOf, facts, caveats, observations } = input
  safeProject(
    () => projectMacroMarket(macroReadPort.queryMacroMarketSnapshot(), asOf, facts, caveats, observations),
    observations, 'macro', MARKET_ANALYSIS_CONTEXT_CAVEATS.queryUnavailable
  )
  safeProject(
    () => projectMacroRates(macroReadPort.queryMacroRatesSnapshot(), asOf, facts, caveats, observations),
    observations, 'macro', MARKET_ANALYSIS_CONTEXT_CAVEATS.queryUnavailable
  )
  const policyRead = await safeQuery(() => macroReadPort.queryPolicyPath({ asOf }))
  safeProject(
    () => projectPolicyPath(policyRead ?? { state: 'unavailable' }, asOf, facts, caveats, observations),
    observations, 'macro', MARKET_ANALYSIS_CONTEXT_CAVEATS.queryUnavailable
  )
}
