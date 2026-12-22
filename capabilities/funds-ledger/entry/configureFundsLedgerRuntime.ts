import { join } from 'node:path'

import type { CapabilityRuntimePorts } from '@platform/capability-registry/runtimePorts'

import {
  configureFundsLedgerRuntime as configureFundsLedgerRuntimeCore,
  type FundsLedgerRuntimePorts
} from '../analysis/capitalSnapshot'
import { etfFlowStaleAfterMs } from '../browser'
import { createCapitalConditionsSnapshotQueryService } from '../capital-conditions/capitalConditionsSnapshotQuery'
import {
  createCapitalConditionsCurrentStateStore,
  createCapitalConditionsStateJsonStorage
} from '../capital-conditions/stablecoinCapitalCurrentStateStore'
import { createFundsLedgerSourceRefresh } from '../capital-conditions/fundsLedgerSourceRefresh'
import {
  configureFundsLedgerReadPorts,
  configureFundsLedgerSourceRefreshPort
} from '../public-query/capitalConditionsReadPorts'
import { createEtfCurrentStateSqliteStorage, createEtfCurrentStateStore } from '../store/etfCurrentStateStore'

export type FundsLedgerPlatformRuntimePorts = FundsLedgerRuntimePorts
  & Partial<Pick<CapabilityRuntimePorts, 'dataDir' | 'platformFetch' | 'jobRuntime' | 'notifications' | 'getTimeZone'>>

type DataSourcesProfilePort = Readonly<{
  crossAssetProfiles?: Readonly<{
    resolveProfile: (sourceId: string) => Promise<Readonly<{ enabled: boolean }>>
  }>
}>

/** 源开关经统一读口查；读口缺失/读失败直接抛，由查询服务判 unavailable，不默默当启用。 */
function stablecoinSourceEnabled(
  readPorts: FundsLedgerRuntimePorts['readPorts'],
  sourceId: string
): Promise<boolean> {
  const store = readPorts.get<DataSourcesProfilePort>('data-sources')?.crossAssetProfiles
  if (store === undefined) throw new Error('funds-ledger:source-profile-store-unavailable')
  return store.resolveProfile(sourceId).then(profile => profile.enabled)
}

/**
 * 平台统一装配入口：核心快照读口 + 供 data-sources 采集作业使用的源刷新口（ETF/稳定币）。
 *
 * 刷新与快照查询必须共用同一对 store 实例：两份 store 各自带内存缓存，刷新写入后查询会读旧值。
 */
export function configureFundsLedgerRuntime(
  ports: FundsLedgerPlatformRuntimePorts | undefined
): void {
  configureFundsLedgerRuntimeCore(ports)
  if (ports === undefined) {
    configureFundsLedgerReadPorts(undefined)
    configureFundsLedgerSourceRefreshPort(undefined)
    return
  }
  if (ports.dataDir === undefined) {
    configureFundsLedgerReadPorts(undefined)
    configureFundsLedgerSourceRefreshPort(undefined)
    return
  }
  const capitalConditionsStore = createCapitalConditionsCurrentStateStore({
    storage: createCapitalConditionsStateJsonStorage(join(ports.dataDir, 'capital-conditions-state.json')),
    ...(ports.log === undefined ? {} : { log: ports.log })
  })
  const etfCurrentStateStore = createEtfCurrentStateStore({
    storage: createEtfCurrentStateSqliteStorage(join(ports.dataDir, 'etf-current-state.sqlite'))
  })
  configureFundsLedgerReadPorts({
    capitalConditionsQuery: createCapitalConditionsSnapshotQueryService({
      store: capitalConditionsStore,
      etfStore: etfCurrentStateStore,
      isEnabled: () => stablecoinSourceEnabled(ports.readPorts, 'defillama-stablecoins'),
      etfStaleAfterMs: etfFlowStaleAfterMs
    })
  })
  if (ports.platformFetch === undefined || ports.jobRuntime === undefined) {
    configureFundsLedgerSourceRefreshPort(undefined)
    return
  }
  configureFundsLedgerSourceRefreshPort(createFundsLedgerSourceRefresh({
    capitalConditionsStore,
    etfCurrentStateStore,
    platformFetch: ports.platformFetch,
    jobRuntime: ports.jobRuntime,
    readPorts: ports.readPorts,
    ...(ports.notifications === undefined ? {} : { notifications: ports.notifications }),
    ...(ports.getTimeZone === undefined ? {} : { getTimeZone: ports.getTimeZone })
  }))
}
