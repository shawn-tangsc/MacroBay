/**
 * market-open 平台统一装配入口（Agent 框架第一切片）：
 * - 旧盘口快照运行态仍交给 `analysis/sessionOpenSnapshot`（旧档只读保留，不新起运行）；
 * - 新酉鸡判断记录 store（`market-open.sqlite`，`ports.dataDir`）与进程内读口 `marketOpenReadPorts`；
 * - store 打不开：fail-closed，读口回 `store-unconfigured`，不静默返回空集。
 */
import { join } from 'node:path'

import type { CapabilityRuntimePorts } from '@platform/capability-registry/runtimePorts'

import { configureMarketOpenRuntime as configureLegacySessionOpenRuntime } from '../analysis/sessionOpenSnapshot'
import { configureMarketOpenReadPorts } from '../public-query/marketOpenReadPorts'
import {
  createMarketOpenVerdictStore,
  marketOpenVerdictStorePolicy,
  type MarketOpenVerdictStore
} from '../store/marketOpenVerdictStore'

export type MarketOpenPlatformRuntimePorts = Pick<CapabilityRuntimePorts, 'now' | 'readPorts' | 'dataDir'>
  & Partial<Pick<CapabilityRuntimePorts, 'log' | 'registerDisposer'>>

let verdictStore: MarketOpenVerdictStore | undefined

export function configureMarketOpenRuntime(
  ports: MarketOpenPlatformRuntimePorts | undefined
): Readonly<{ dispose: () => void }> | undefined {
  configureLegacySessionOpenRuntime(ports === undefined ? undefined : { now: ports.now, readPorts: ports.readPorts })
  verdictStore?.close()
  verdictStore = undefined
  if (ports === undefined) {
    configureMarketOpenReadPorts(undefined)
    return undefined
  }
  try {
    verdictStore = createMarketOpenVerdictStore(join(ports.dataDir, marketOpenVerdictStorePolicy.fileName))
    configureMarketOpenReadPorts({ store: verdictStore, now: ports.now })
  } catch (error) {
    verdictStore = undefined
    configureMarketOpenReadPorts(undefined)
    ports.log?.('warn', 'MARKET_OPEN_VERDICT_STORE_UNAVAILABLE', {
      reason: error instanceof Error ? error.message : String(error)
    })
  }
  const dispose = (): void => {
    configureMarketOpenReadPorts(undefined)
    verdictStore?.close()
    verdictStore = undefined
  }
  ports.registerDisposer?.(dispose)
  return { dispose }
}

/** 只给用例：当前是否已接上判断记录 store。 */
export function marketOpenVerdictStoreConfigured(): boolean {
  return verdictStore !== undefined
}
