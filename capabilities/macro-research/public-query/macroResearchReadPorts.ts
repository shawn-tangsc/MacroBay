import {
  createMacroReadPort,
  type MacroHistoryAsOfQuery,
  type MacroRatesSnapshotReader,
  type MacroSnapshotQuery,
  type PolicyPathContextQuery
} from './macroReadPort'

/**
 * macro-research 的进程内公开读口（manifest `readPorts` 指向这里）。
 *
 * 装配根在宏观/政策查询建成后绑定一次（`set*Query`）；未绑定时各口按旧实现的失败语义回答
 * 不可用（同步口 `undefined`、政策路径 `{ state: 'unavailable' }`），不伪造空数据。
 */
const macroReadPort = createMacroReadPort()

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
  queryPolicyPath: macroReadPort.queryPolicyPath
})
