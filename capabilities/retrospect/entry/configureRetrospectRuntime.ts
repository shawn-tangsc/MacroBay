/**
 * 午马能力运行时装配（B1）：构造连接服务并把 B1 方法按 manifest `ipc` 声明注册到平台 IPC。
 *
 * - 数据根由平台装配注入（`<userData>/capabilities/retrospect/` 由产品 bootstrap 传入），能力不找 userData；
 * - 出网只用平台注入的 `ports.platformFetch`；密钥只用平台 `ports.secretVault`；
 * - 能力包不写产品 id；产品路由由 `productServiceRoutes` 从能力入口取常量展开。
 */
import type { CapabilityRuntimePorts } from '@platform/capability-registry/runtimePorts'
import { recordWork } from '@platform/agent-hall'
import { join } from 'node:path'

import type { RetrospectCommandErrorCode } from '../contracts/connectionState'
import {
  RETROSPECT_CONFIG_METHODS,
  RETROSPECT_READ_METHODS
} from '../contracts/methods'
import type { SyncPolicy } from '../contracts/states'
import { createRetrospectService, type RetrospectService } from '../application/connectionService'
import { createPortfolioService } from '../application/portfolioService'
import { createTradeService } from '../application/tradeService'
import {
  registerRetrospectSnapshotHandler,
  syncRetrospectSnapshotSchedules
} from '../jobs/snapshotJob'
import {
  registerRetrospectTradeJobs,
  syncRetrospectTradeSchedules
} from '../jobs/tradeJobs'

function recordOf(payload: unknown): Record<string, unknown> | undefined {
  return typeof payload === 'object' && payload !== null && !Array.isArray(payload)
    ? payload as Record<string, unknown>
    : undefined
}

function stringOf(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined
}

function stringRecordOf(value: unknown): Record<string, string> | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined
  const result: Record<string, string> = {}
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    if (typeof item !== 'string') return undefined
    result[key] = item
  }
  return result
}

function badInput(): Readonly<{ ok: false; errorCode: RetrospectCommandErrorCode }> {
  return Object.freeze({ ok: false, errorCode: 'unknown' as const })
}

function syncPolicyOf(value: unknown): SyncPolicy | null | 'invalid' {
  if (value === null || value === undefined) return null
  if (value === 'manual' || value === 'balanced' || value === 'realtime') return value
  return 'invalid'
}

function invoke(input: Readonly<{
  ports: CapabilityRuntimePorts
  service: RetrospectService
  onChanged?: () => Promise<void>
}>): void {
  const { ports, service } = input
  const register = (method: string, handler: (payload: unknown) => unknown): void => {
    ports.ipc.register(ports.productId, method, handler)
  }
  const registerMutation = (method: string, handler: (payload: unknown) => unknown): void => {
    register(method, async (payload) => {
      const result = await handler(payload)
      if (input.onChanged !== undefined) await input.onChanged()
      return result
    })
  }
  register(RETROSPECT_READ_METHODS.getState, () => service.getState())
  register(RETROSPECT_READ_METHODS.getExchangeCatalog, () => service.getExchangeCatalog())
  register(RETROSPECT_READ_METHODS.getEgressIp, () => service.getEgressIp())
  register(RETROSPECT_READ_METHODS.getPortfolioSnapshot, async (payload) => {
    const record = recordOf(payload)
    if (record === undefined || record.connectionId === undefined) return service.getPortfolioSnapshot({})
    const connectionId = stringOf(record.connectionId)
    if (connectionId === undefined) return badInput()
    return service.getPortfolioSnapshot({ connectionId })
  })
  register(RETROSPECT_READ_METHODS.listTrades, async (payload) => {
    const record = recordOf(payload)
    if (record === undefined) return badInput()
    const connectionId = record.connectionId === undefined ? undefined : stringOf(record.connectionId)
    if (record.connectionId !== undefined && connectionId === undefined) return badInput()
    const marketKind = record.marketKind === undefined ? 'all' : record.marketKind
    if (marketKind !== 'all' && marketKind !== 'spot' && marketKind !== 'derivative') return badInput()
    return service.listTrades({
      ...(connectionId === undefined ? {} : { connectionId }),
      marketKind
    })
  })
  register(RETROSPECT_READ_METHODS.getTradeDetail, async (payload) => {
    const record = recordOf(payload)
    const tradeId = stringOf(record?.tradeId)
    if (record === undefined || tradeId === undefined) return badInput()
    return service.getTradeDetail(tradeId)
  })
  registerMutation(RETROSPECT_CONFIG_METHODS.saveConnection, async (payload) => {
    const record = recordOf(payload)
    const exchangeId = stringOf(record?.exchangeId)
    if (record === undefined || exchangeId === undefined) return badInput()
    const displayName = record.displayName === undefined ? undefined : stringOf(record.displayName)
    return service.saveConnection({ exchangeId, ...(displayName === undefined ? {} : { displayName }) })
  })
  registerMutation(RETROSPECT_CONFIG_METHODS.setCredentials, async (payload) => {
    const record = recordOf(payload)
    const connectionId = stringOf(record?.connectionId)
    const fields = stringRecordOf(record?.fields)
    if (record === undefined || connectionId === undefined || fields === undefined) return badInput()
    return service.setCredentials({ connectionId, fields })
  })
  register(RETROSPECT_CONFIG_METHODS.revealCredential, async (payload) => {
    const record = recordOf(payload)
    const connectionId = stringOf(record?.connectionId)
    const fieldId = stringOf(record?.fieldId)
    if (record === undefined || connectionId === undefined || fieldId === undefined) return badInput()
    return service.revealCredential({ connectionId, fieldId })
  })
  register(RETROSPECT_CONFIG_METHODS.testConnection, async (payload) => {
    const record = recordOf(payload)
    if (record === undefined) return badInput()
    const connectionId = stringOf(record.connectionId)
    const exchangeId = stringOf(record.exchangeId)
    const fields = record.fields === undefined ? undefined : stringRecordOf(record.fields)
    if (record.fields !== undefined && fields === undefined) return badInput()
    if (connectionId === undefined && exchangeId === undefined) return badInput()
    return service.testConnection({
      ...(connectionId === undefined ? {} : { connectionId }),
      ...(exchangeId === undefined ? {} : { exchangeId }),
      ...(fields === undefined ? {} : { fields })
    })
  })
  registerMutation(RETROSPECT_CONFIG_METHODS.setConnectionEnabled, async (payload) => {
    const record = recordOf(payload)
    const connectionId = stringOf(record?.connectionId)
    if (record === undefined || connectionId === undefined || typeof record.enabled !== 'boolean') return badInput()
    return service.setConnectionEnabled({ connectionId, enabled: record.enabled })
  })
  registerMutation(RETROSPECT_CONFIG_METHODS.setSyncPolicy, async (payload) => {
    const record = recordOf(payload)
    if (record === undefined) return badInput()
    const connectionId = record.connectionId === undefined ? undefined : stringOf(record.connectionId)
    if (record.connectionId !== undefined && connectionId === undefined) return badInput()
    const policy = syncPolicyOf(record.policy)
    if (policy === 'invalid') return { ok: false, errorCode: 'invalid-sync-policy' as const }
    return service.setSyncPolicy({
      ...(connectionId === undefined ? {} : { connectionId }),
      policy
    })
  })
  registerMutation(RETROSPECT_CONFIG_METHODS.setTradeSyncEnabled, async (payload) => {
    const record = recordOf(payload)
    const connectionId = stringOf(record?.connectionId)
    if (record === undefined || connectionId === undefined || typeof record.enabled !== 'boolean') return badInput()
    return service.setTradeSyncEnabled({ connectionId, enabled: record.enabled })
  })
  register(RETROSPECT_CONFIG_METHODS.refreshSnapshot, async (payload) => {
    const record = recordOf(payload)
    const connectionId = stringOf(record?.connectionId)
    if (record === undefined || connectionId === undefined) return badInput()
    return service.refreshSnapshot({ connectionId })
  })
  register(RETROSPECT_CONFIG_METHODS.resyncTrades, async (payload) => {
    const record = recordOf(payload)
    const connectionId = stringOf(record?.connectionId)
    if (record === undefined || connectionId === undefined) return badInput()
    return service.resyncTrades({ connectionId })
  })
  registerMutation(RETROSPECT_CONFIG_METHODS.clearCredentials, async (payload) => {
    const record = recordOf(payload)
    const connectionId = stringOf(record?.connectionId)
    if (record === undefined || connectionId === undefined) return badInput()
    return service.clearCredentials({ connectionId })
  })
}

export function configureRetrospectRuntime(
  ports: CapabilityRuntimePorts | undefined
): Readonly<{ start: () => Promise<void>; dispose: () => void }> | undefined {
  if (ports === undefined) return undefined
  const service = createRetrospectService({
    dataDir: join(ports.dataDir, 'retrospect'),
    ...(ports.secretVault === undefined ? {} : { secretVault: ports.secretVault }),
    fetch: ports.platformFetch,
    now: ports.now,
    portfolioServiceFactory: createPortfolioService,
    tradeServiceFactory: createTradeService,
    ...(ports.probeEgressIp === undefined ? {} : { probeEgressIp: ports.probeEgressIp }),
    ...(ports.log === undefined ? {} : { log: ports.log }),
    ...(ports.createPlatformWebSocket === undefined
      ? {} : { createPlatformWebSocket: ports.createPlatformWebSocket })
  })
  const jobRuntime = ports.jobRuntime
  const syncSchedules = async (): Promise<void> => {
    if (jobRuntime === undefined) return
    try {
      await syncRetrospectSnapshotSchedules(service, jobRuntime)
      await syncRetrospectTradeSchedules(service, jobRuntime)
      await service.reconcileStreams?.()
    } catch {
      ports.log?.('warn', 'retrospect.snapshot.schedule-sync-failed')
    }
  }
  invoke({ ports, service, onChanged: syncSchedules })
  if (jobRuntime !== undefined) {
    registerRetrospectSnapshotHandler(service, jobRuntime, {
      record: (input) => { recordWork(input) },
      now: ports.now
    })
    registerRetrospectTradeJobs(service, jobRuntime, {
      record: (input) => { recordWork(input) },
      now: ports.now
    })
  }
  return {
    start: syncSchedules,
    dispose: () => { service.disposeStreams?.() }
  }
}
