import { capitalConditionsSnapshotPolicy } from '../contracts/capitalConditionsQueryContracts'
import type {
  CapitalConditionsSnapshotQueryInput,
  CapitalConditionsSnapshotResult
} from '../contracts/capitalConditionsQueryTypes'
import type { FundsLedgerSourceRefreshPort } from '../capital-conditions/fundsLedgerSourceRefresh'

/**
 * 资金面快照读口（§4.1.19 ①：从原产品公开查询面迁回能力公开入口）。
 *
 * 查询实例由装配层用 `createCapitalConditionsSnapshotQueryService` 建好后传入；本读口只保留
 * 原聚合壳的最后一层兜底语义：没接查询实例时回显式 unavailable（带同一失败码），
 * 不当成空快照。已接实例时原样转发入参，异常继续上抛给调用方/`safeQuery`（与旧实现一致）。
 */
export type CapitalConditionsQueryLike = Readonly<{
  query: (input: CapitalConditionsSnapshotQueryInput) => Promise<CapitalConditionsSnapshotResult>
}>

export type CapitalConditionsReadPortInput = Readonly<{
  capitalConditionsQuery?: CapitalConditionsQueryLike
}>

export type CapitalConditionsReadPort = Readonly<{
  queryCapitalConditionsSnapshot: (
    input: CapitalConditionsSnapshotQueryInput
  ) => Promise<CapitalConditionsSnapshotResult>
}>

export function createCapitalConditionsReadPort(
  input: CapitalConditionsReadPortInput = {}
): CapitalConditionsReadPort {
  return Object.freeze({
    queryCapitalConditionsSnapshot: async (queryInput) => input.capitalConditionsQuery?.query(queryInput) ?? ({
      state: 'unavailable',
      failureCode: capitalConditionsSnapshotPolicy.unavailableFailureCode
    })
  })
}

let configuredReadPort: CapitalConditionsReadPort | undefined
let configuredSourceRefresh: FundsLedgerSourceRefreshPort | undefined

/** 平台装配/能力 configure 在启动时绑定一次；传 `undefined` 只供用例清理。 */
export function configureFundsLedgerReadPorts(input: CapitalConditionsReadPortInput | undefined): void {
  configuredReadPort = input === undefined ? undefined : createCapitalConditionsReadPort(input)
}

export function fundsLedgerReadPortsConfigured(): boolean {
  return configuredReadPort !== undefined
}

/** 采集作业刷新口（data-sources 的 collectSource 分支经读口调用）；配置/清理由能力运行时做。 */
export function configureFundsLedgerSourceRefreshPort(port: FundsLedgerSourceRefreshPort | undefined): void {
  configuredSourceRefresh = port
}

/** 公开读口方法（平台按 manifest 的 `readPorts` / `entrypoints.handler` 调用）。 */
export const queryCapitalConditionsSnapshot = async (
  input: CapitalConditionsSnapshotQueryInput
): Promise<CapitalConditionsSnapshotResult> => {
  if (configuredReadPort !== undefined) return configuredReadPort.queryCapitalConditionsSnapshot(input)
  return {
    state: 'unavailable',
    failureCode: capitalConditionsSnapshotPolicy.unavailableFailureCode
  }
}

export const fundsLedgerReadPorts = Object.freeze({
  queryCapitalConditionsSnapshot,
  get sourceRefresh() {
    return configuredSourceRefresh
  }
})
