import type { CapabilityRuntimePorts } from '@platform/capability-registry/runtimePorts'

import {
  configureFundsLedgerRuntime as configureFundsLedgerRuntimeCore,
  type FundsLedgerRuntimePorts
} from '../analysis/capitalSnapshot'
import { configureFundsLedgerSourceRefreshPort } from '../public-query/capitalConditionsReadPorts'
import { createFundsLedgerSourceRefresh } from '../capital-conditions/fundsLedgerSourceRefresh'

export type FundsLedgerPlatformRuntimePorts = FundsLedgerRuntimePorts
  & Partial<Pick<CapabilityRuntimePorts, 'dataDir' | 'platformFetch' | 'jobRuntime' | 'notifications' | 'getTimeZone'>>

/** 平台统一装配入口：核心快照读口 + 供 data-sources 采集作业使用的源刷新口（ETF/稳定币）。 */
export function configureFundsLedgerRuntime(
  ports: FundsLedgerPlatformRuntimePorts | undefined
): void {
  configureFundsLedgerRuntimeCore(ports)
  if (ports === undefined) {
    configureFundsLedgerSourceRefreshPort(undefined)
    return
  }
  if (ports.dataDir === undefined || ports.platformFetch === undefined || ports.jobRuntime === undefined) {
    configureFundsLedgerSourceRefreshPort(undefined)
    return
  }
  configureFundsLedgerSourceRefreshPort(createFundsLedgerSourceRefresh({
    dataDir: ports.dataDir,
    platformFetch: ports.platformFetch,
    jobRuntime: ports.jobRuntime,
    readPorts: ports.readPorts,
    ...(ports.notifications === undefined ? {} : { notifications: ports.notifications }),
    ...(ports.getTimeZone === undefined ? {} : { getTimeZone: ports.getTimeZone }),
    ...(ports.log === undefined ? {} : { log: ports.log })
  }))
}
