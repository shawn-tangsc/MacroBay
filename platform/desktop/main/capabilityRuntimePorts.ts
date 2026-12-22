/**
 * 主进程侧构造统一 `CapabilityRuntimePorts`（§4.1.20.6 ①）的装配器。
 *
 * 平台给所有能力的端口从这里一处产出：app.ts 只注入宿主对象，workerRuntime、
 * structuredModelInvocation 等平台服务在这里补齐。`readPorts` 由 capabilityAssembly 装配时注入。
 */
import type { CapabilityRuntimePorts } from '@platform/capability-registry/runtimePorts'
import { randomUUID } from 'node:crypto'
import { session } from 'electron'
import { createStructuredModelInvocationService } from '@platform/ai/invocation/structuredModelInvocation'
import { createDeferredAnalysisRepository, createDeferredWorkLog } from '@platform/ai/analysis-run/store/analysisRepositoryRuntime'
import { createAnalysisWebEvidenceLookup } from '@platform/ai/analysis-run/evidence/webEvidenceLookup'
import { createManagedWorkerRuntime } from '@platform/jobs'
import { createAgentChangeLog } from '@platform/ai/product-tools/agentChangeLog'
import { join } from 'node:path'
import { detectEgressIp } from '../../network/egressIp'
import { isProxyEndpointReachable, parseResolvedProxy } from '../../network/proxySelfTest'

export type DesktopCapabilityRuntimePortsInput = Readonly<{
  productId: string
  dataDir: string
  now: CapabilityRuntimePorts['now']
  newId?: CapabilityRuntimePorts['newId']
  log?: CapabilityRuntimePorts['log']
  jobRuntime: CapabilityRuntimePorts['jobRuntime']
  workerRuntime?: CapabilityRuntimePorts['workerRuntime']
  eventBusRuntime: CapabilityRuntimePorts['eventBusRuntime']
  ipc: CapabilityRuntimePorts['ipc']
  notifications: unknown
  platformFetch: CapabilityRuntimePorts['platformFetch']
  probeEgressIp?: CapabilityRuntimePorts['probeEgressIp']
  getNetworkSettings: CapabilityRuntimePorts['getNetworkSettings']
  createPlatformWebSocket: CapabilityRuntimePorts['createPlatformWebSocket']
  getAppLanguage: CapabilityRuntimePorts['getAppLanguage']
  getTimeZone: CapabilityRuntimePorts['getTimeZone']
  getProviderState: CapabilityRuntimePorts['getProviderState']
  secretVault?: CapabilityRuntimePorts['secretVault']
  webSearch?: CapabilityRuntimePorts['webSearch']
  webEvidence?: CapabilityRuntimePorts['webEvidence']
  readPlatformPage?: unknown
  capturePoster?: unknown
  structuredModelInvocation?: CapabilityRuntimePorts['structuredModelInvocation']
  analysisRepository?: CapabilityRuntimePorts['analysisRepository']
  onSettingsCommitted?: CapabilityRuntimePorts['onSettingsCommitted']
  registerCache?: CapabilityRuntimePorts['registerCache']
  registerDisposer?: CapabilityRuntimePorts['registerDisposer']
}>

export function createDesktopCapabilityRuntimePorts(
  input: DesktopCapabilityRuntimePortsInput
): Omit<CapabilityRuntimePorts, 'readPorts'> {
  const structuredModelInvocation = input.structuredModelInvocation ?? createStructuredModelInvocationService({
    getProviderState: input.getProviderState,
    fetch: input.platformFetch
  })
  const webEvidence = input.webEvidence ?? (input.webSearch?.searchWeb === undefined ? undefined : {
    lookup: createAnalysisWebEvidenceLookup({
      searchWeb: input.webSearch.searchWeb,
      ...(input.webSearch.isWebSearchProviderReady === undefined
        ? {}
        : { isProviderReady: input.webSearch.isWebSearchProviderReady })
    }),
    now: input.now
  })
  const probeEgressIp = input.probeEgressIp ?? ((timeoutMs?: number) => detectEgressIp({
    fetch: input.platformFetch,
    now: input.now,
    ...(timeoutMs === undefined ? {} : { timeoutMs }),
    resolveProxyRoute: async (url) => parseResolvedProxy(await session.defaultSession.resolveProxy(url)),
    isProxyReachable: (endpoint) => isProxyEndpointReachable(endpoint)
  }))
  const ports = {
    productId: input.productId,
    dataDir: input.dataDir,
    now: input.now,
    newId: input.newId ?? (() => randomUUID()),
    ...(input.log === undefined ? {} : { log: input.log }),
    jobRuntime: input.jobRuntime,
    workerRuntime: input.workerRuntime ?? createManagedWorkerRuntime(),
    eventBusRuntime: input.eventBusRuntime,
    ipc: input.ipc,
    notifications: input.notifications as CapabilityRuntimePorts['notifications'],
    platformFetch: input.platformFetch,
    probeEgressIp,
    getNetworkSettings: input.getNetworkSettings,
    createPlatformWebSocket: input.createPlatformWebSocket,
    getAppLanguage: input.getAppLanguage,
    getTimeZone: input.getTimeZone,
    getProviderState: input.getProviderState,
    ...(input.secretVault === undefined ? {} : { secretVault: input.secretVault }),
    ...(input.webSearch === undefined ? {} : { webSearch: input.webSearch }),
    ...(webEvidence === undefined ? {} : { webEvidence }),
    ...(input.readPlatformPage === undefined ? {} : { readPlatformPage: input.readPlatformPage as CapabilityRuntimePorts['readPlatformPage'] }),
    ...(input.capturePoster === undefined ? {} : { capturePoster: input.capturePoster as CapabilityRuntimePorts['capturePoster'] }),
    structuredModelInvocation,
    analysisRepository: input.analysisRepository ?? createDeferredAnalysisRepository(),
    workLog: createDeferredWorkLog(),
    openAgentChangeLog: (request: Readonly<{ tableName: string; fileName?: string }>) =>
      createAgentChangeLog(join(input.dataDir, request.fileName ?? 'agent-change-log.sqlite'), { tableName: request.tableName }),
    ...(input.onSettingsCommitted === undefined ? {} : { onSettingsCommitted: input.onSettingsCommitted }),
    ...(input.registerCache === undefined ? {} : { registerCache: input.registerCache }),
    ...(input.registerDisposer === undefined ? {} : { registerDisposer: input.registerDisposer })
  }
  return ports
}
