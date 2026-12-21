/**
 * 平台自动装配入口（§4.1.17 / §4.1.19 / §4.1.20.6）：
 * 只消费生成清单 `capabilityAssembly` 与 `capabilityReadPorts`，不静态 import 能力或产品。
 */
import { capabilityAssembly } from '@capabilities/generated/capabilityAssembly'
import { capabilityJobs } from '@capabilities/generated/capabilityJobs'
import { capabilityReadPorts } from '@capabilities/generated/capabilityReadPorts'
import { registerDeclaredCapabilityJobs, type JobRuntime } from '@platform/jobs'
import type { CapabilityAssemblyEntry, CapabilityReadPortsEntry } from '@platform/capability-registry/assembly'

export type CapabilityRuntimeLifecycle = Readonly<{
  start?: () => Promise<void> | void
  dispose?: () => void
}>

/** 平台给所有能力的统一端口对象；各能力按自己的子类型接收。 */
export type CapabilityRuntimePorts = Readonly<{
  productId: string
  dataDir: string
  now: () => string
  log?: (level: 'info' | 'warn' | 'error', event: string, fields?: Readonly<Record<string, unknown>>) => void
  jobRuntime: unknown
  workerRuntime: unknown
  eventBusRuntime: unknown
  ipc: Readonly<{ register: unknown; emit: (channel: string, payload: unknown) => void }>
  notifications: unknown
  platformFetch: typeof fetch
  getNetworkSettings: () => Promise<unknown>
  createPlatformWebSocket: () => new (...args: never[]) => unknown
  getAppLanguage: () => Promise<'zh-CN' | 'en-US'>
  getTimeZone: () => string
  getProviderState: () => Promise<unknown>
  secretVault?: unknown
  webSearch?: unknown
  readPlatformPage?: (url: string, opts?: unknown) => Promise<unknown>
  capturePoster?: (input: unknown) => Promise<unknown>
  structuredModelInvocation: unknown
  analysisRepository: unknown
  onSettingsCommitted?: (listener: (change: Readonly<{ changedKeys: readonly string[] }>) => void) => () => void
  registerCache?: unknown
  registerDisposer?: unknown
  readPorts: Readonly<{ get<T = unknown>(capabilityId: string): T | undefined }>
}>

export type CapabilityRuntimeConfigurator = (
  ports: CapabilityRuntimePorts
) => CapabilityRuntimeLifecycle | void

export type CapabilityAssemblyEntryWithRuntime = Omit<CapabilityAssemblyEntry, 'configureRuntime'> & Readonly<{
  configureRuntime?: CapabilityRuntimeConfigurator
}>

export type CapabilityAssemblyFailure =
  | Readonly<{ code: 'unknown-capability'; capabilityId: string }>
  | Readonly<{ code: 'read-port-missing'; capabilityId: string; target: string }>
  | Readonly<{ code: 'read-capability-disabled'; capabilityId: string; target: string }>
  | Readonly<{ code: 'ipc-channel-outside-routes'; capabilityId: string; channel: string }>
  | Readonly<{ code: 'duplicate-ipc-channel'; capabilityId: string; channel: string }>
  | Readonly<{ code: 'duplicate-job-id'; capabilityId: string; jobId: string }>

export type CapabilityAssemblyInstance = Readonly<{
  validate: (enabled: readonly string[], serviceRoutes?: readonly string[]) => readonly CapabilityAssemblyFailure[]
  configure: (enabled: readonly string[], ports: Omit<CapabilityRuntimePorts, 'readPorts'>, serviceRoutes?: readonly string[]) => Promise<CapabilityRuntimeLifecycle>
}>

function validate(
  enabled: readonly string[],
  entries: readonly CapabilityAssemblyEntryWithRuntime[],
  readPortIds: ReadonlySet<string>,
  serviceRoutes?: readonly string[]
): readonly CapabilityAssemblyFailure[] {
  const failures: CapabilityAssemblyFailure[] = []
  const enabledSet = new Set(enabled)
  const routes = serviceRoutes === undefined ? undefined : new Set(serviceRoutes)
  for (const id of enabled) {
    if (!entries.some((entry) => entry.capabilityId === id)) failures.push({ code: 'unknown-capability', capabilityId: id })
  }
  const seenChannels = new Set<string>()
  const seenJobs = new Set<string>()
  for (const entry of entries) {
    if (!enabledSet.has(entry.capabilityId) && entry.kind !== 'common') continue
    for (const target of entry.reads ?? []) {
      if (!enabledSet.has(target) && !entries.some((each) => each.capabilityId === target && each.kind === 'common')) {
        failures.push({ code: 'read-capability-disabled', capabilityId: entry.capabilityId, target })
      }
      if (!readPortIds.has(target)) failures.push({ code: 'read-port-missing', capabilityId: entry.capabilityId, target })
    }
    for (const channel of entry.ipcChannels ?? []) {
      if (routes !== undefined && !routes.has(channel)) failures.push({ code: 'ipc-channel-outside-routes', capabilityId: entry.capabilityId, channel })
      if (seenChannels.has(channel)) failures.push({ code: 'duplicate-ipc-channel', capabilityId: entry.capabilityId, channel })
      seenChannels.add(channel)
    }
    for (const jobId of entry.jobIds ?? []) {
      if (seenJobs.has(jobId)) failures.push({ code: 'duplicate-job-id', capabilityId: entry.capabilityId, jobId })
      seenJobs.add(jobId)
    }
  }
  return failures
}

/**
 * 组装一次能力装配：common 恒启用排最前，再按 product.manifest.capabilities 的顺序；
 * configure 全部完成后按同序 await start()；dispose 逆序。
 */
export function createCapabilityAssembly(
  entries: readonly CapabilityAssemblyEntryWithRuntime[],
  readPortEntries: readonly CapabilityReadPortsEntry[]
): CapabilityAssemblyInstance {
  const readPortMap = new Map(readPortEntries.map((entry) => [entry.capabilityId, entry.readPorts]))
  const readPortIds = new Set(readPortMap.keys())
  return {
    validate: (enabled, serviceRoutes) => validate(enabled, entries, readPortIds, serviceRoutes),
    async configure(enabled, ports, serviceRoutes) {
      const failures = validate(enabled, entries, readPortIds, serviceRoutes)
      if (failures.length > 0) {
        throw new Error(`capability-assembly-invalid:${failures.map((failure) => JSON.stringify(failure)).join(',')}`)
      }
      const entryById = new Map(entries.map((entry) => [entry.capabilityId, entry]))
      const order = [
        ...entries.filter((entry) => entry.kind === 'common').map((entry) => entry.capabilityId),
        ...enabled.filter((id) => !entries.some((entry) => entry.capabilityId === id && entry.kind === 'common'))
      ]
      const readPorts = Object.freeze({
        get: <T = unknown>(capabilityId: string): T | undefined => readPortMap.get(capabilityId) as T | undefined
      })
      const runtimePorts: CapabilityRuntimePorts = Object.freeze({ ...ports, readPorts })
      const lifecycles: CapabilityRuntimeLifecycle[] = []
      for (const id of order) {
        const entry = entryById.get(id)
        if (entry?.configureRuntime === undefined) continue
        const lifecycle = (entry.configureRuntime as (input: unknown) => CapabilityRuntimeLifecycle | void)(runtimePorts)
        if (lifecycle !== undefined) lifecycles.push(lifecycle)
      }
      for (const lifecycle of lifecycles) await lifecycle.start?.()
      return {
        dispose: () => {
          for (const lifecycle of [...lifecycles].reverse()) lifecycle.dispose?.()
        }
      }
    }
  }
}

export const capabilityAssemblyRuntime = createCapabilityAssembly(
  capabilityAssembly as unknown as readonly CapabilityAssemblyEntryWithRuntime[],
  capabilityReadPorts
)

/**
 * 过渡期平台入口：先用生成清单做 fail-closed 校验；产品端口构建器尚未全部并入时，
 * 调用方可提供 legacyConfigureRuntime（仍由产品 bootstrap 负责本轮端口构建）。
 * 两种方式互斥：提供 legacy 时不再直接调用各能力 configure，避免端口形状未统一前误调。
 */
export async function runCapabilityAssembly(input: Readonly<{
  enabledCapabilities: readonly string[]
  ports?: Omit<CapabilityRuntimePorts, 'readPorts'>
  legacyConfigureRuntime?: () => void | Promise<void>
  serviceRoutes?: readonly string[]
  jobRuntime?: JobRuntime
  productId?: string
}>): Promise<void> {
  const failures = capabilityAssemblyRuntime.validate(input.enabledCapabilities, input.serviceRoutes)
  if (failures.length > 0) {
    throw new Error(`capability-assembly-invalid:${failures.map((failure) => JSON.stringify(failure)).join(',')}`)
  }
  if (input.legacyConfigureRuntime !== undefined) {
    await input.legacyConfigureRuntime()
  } else {
    if (input.ports === undefined) throw new Error('capability-assembly-ports-required')
    await capabilityAssemblyRuntime.configure(input.enabledCapabilities, input.ports, input.serviceRoutes)
  }
  if (input.jobRuntime !== undefined) {
    const commonCapabilities = capabilityAssembly
      .filter((entry) => 'kind' in entry && entry.kind === 'common')
      .map((entry) => entry.capabilityId)
    await registerDeclaredCapabilityJobs(input.jobRuntime, capabilityJobs, [...input.enabledCapabilities, ...commonCapabilities], {
      ...(input.productId === undefined ? {} : { productId: input.productId })
    })
  }
}
