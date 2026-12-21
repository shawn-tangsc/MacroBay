/**
 * 平台自动装配入口（§4.1.17 / §4.1.19 / §4.1.20.6）：
 * 只消费生成清单 `capabilityAssembly` 与 `capabilityReadPorts`，不静态 import 能力或产品。
 */
import { capabilityAssembly } from '@capabilities/generated/capabilityAssembly'
import { capabilityAgentRoles } from '@capabilities/generated/capabilityAgentRoles'
import { capabilityJobs } from '@capabilities/generated/capabilityJobs'
import { capabilityReadPorts } from '@capabilities/generated/capabilityReadPorts'
import { providerSourceItems, sourceCatalogEntries } from '@capabilities/generated/sourceRegistry'
import { registerDeclaredCapabilityJobs, type JobRuntime } from '@platform/jobs'
import { provenanceMethods } from '@platform/ai/analysis-run/contracts/provenanceContracts'
import { registerProvenanceIpc } from '@platform/ai/analysis-run/provenance/registerProvenanceIpc'
import type { CapabilityAssemblyEntry, CapabilityReadPortsEntry } from '@platform/capability-registry/assembly'
import type { CapabilityRuntimePorts } from '@platform/capability-registry/runtimePorts'
import {
  configureCurrentCapabilityQueryDispatch,
  createCapabilityQueryDispatch
} from '@platform/ai/analysis-run/query/capabilityQueryDispatch'
import { configurePlatformAnalysisRuntime } from './analysisRuntimeAssembly'

export type { CapabilityRuntimePorts } from '@platform/capability-registry/runtimePorts'

export type CapabilityRuntimeLifecycle = Readonly<{
  start?: () => Promise<void> | void
  dispose?: () => void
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
  validate: (
    enabled: readonly string[],
    serviceRoutes?: readonly string[],
    readRequiredFor?: ReadonlySet<string>
  ) => readonly CapabilityAssemblyFailure[]
  configure: (enabled: readonly string[], ports: Omit<CapabilityRuntimePorts, 'readPorts'>, serviceRoutes?: readonly string[]) => Promise<CapabilityRuntimeLifecycle>
  configureCapabilities: (
    enabled: readonly string[],
    only: readonly string[],
    ports: Omit<CapabilityRuntimePorts, 'readPorts'>,
    serviceRoutes?: readonly string[]
  ) => Promise<CapabilityRuntimeLifecycle>
}>

function validate(
  enabled: readonly string[],
  entries: readonly CapabilityAssemblyEntryWithRuntime[],
  readPortIds: ReadonlySet<string>,
  serviceRoutes?: readonly string[],
  readRequiredFor?: ReadonlySet<string>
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
    if (readRequiredFor === undefined || readRequiredFor.has(entry.capabilityId)) {
      for (const target of entry.reads ?? []) {
        if (!enabledSet.has(target) && !entries.some((each) => each.capabilityId === target && each.kind === 'common')) {
          failures.push({ code: 'read-capability-disabled', capabilityId: entry.capabilityId, target })
        }
        if (!readPortIds.has(target)) failures.push({ code: 'read-port-missing', capabilityId: entry.capabilityId, target })
      }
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
  const configureSubset = async (
    enabled: readonly string[],
    only: readonly string[] | undefined,
    ports: Omit<CapabilityRuntimePorts, 'readPorts'>,
    serviceRoutes?: readonly string[]
  ): Promise<CapabilityRuntimeLifecycle> => {
    const wanted = only === undefined ? undefined : new Set(only)
    const failures = validate(enabled, entries, readPortIds, serviceRoutes, wanted)
    if (failures.length > 0) {
      throw new Error(`capability-assembly-invalid:${failures.map((failure) => JSON.stringify(failure)).join(',')}`)
    }
    const entryById = new Map(entries.map((entry) => [entry.capabilityId, entry]))
    const baseOrder = [
      ...entries.filter((entry) => entry.kind === 'common').map((entry) => entry.capabilityId),
      ...enabled.filter((id) => !entries.some((entry) => entry.capabilityId === id && entry.kind === 'common'))
    ]
    if (only !== undefined) {
      const unknown = [...new Set(only)].filter((id) => !baseOrder.includes(id))
      if (unknown.length > 0) throw new Error(`capability-assembly-unknown-capability:${unknown.join(',')}`)
    }
    const order = wanted === undefined ? baseOrder : baseOrder.filter((id) => wanted.has(id))
    const readPorts = Object.freeze({
      get: <T = unknown>(capabilityId: string): T | undefined => readPortMap.get(capabilityId) as T | undefined
    })
    const runtimePorts: CapabilityRuntimePorts = Object.freeze({ ...ports, readPorts })
    configureCurrentCapabilityQueryDispatch(createCapabilityQueryDispatch(runtimePorts.readPorts, {
      analysisRepository: runtimePorts.analysisRepository
    }))
    const lifecycles: CapabilityRuntimeLifecycle[] = []
    for (const id of order) {
      const entry = entryById.get(id)
      if (entry?.configureRuntime === undefined) continue
      const lifecycle = (entry.configureRuntime as (input: unknown) => CapabilityRuntimeLifecycle | void)(runtimePorts)
      if (lifecycle !== undefined) lifecycles.push(lifecycle)
    }
    configurePlatformAnalysisRuntime(runtimePorts)
    for (const lifecycle of lifecycles) await lifecycle.start?.()
    return {
      dispose: () => {
        configureCurrentCapabilityQueryDispatch(undefined)
        for (const lifecycle of [...lifecycles].reverse()) lifecycle.dispose?.()
      }
    }
  }
  return {
    validate: (enabled, serviceRoutes, readRequiredFor) => validate(enabled, entries, readPortIds, serviceRoutes, readRequiredFor),
    configure: (enabled, ports, serviceRoutes) => configureSubset(enabled, undefined, ports, serviceRoutes),
    configureCapabilities: (enabled, only, ports, serviceRoutes) => configureSubset(enabled, only, ports, serviceRoutes)
  }
}

/** 平台级读口：不属于某个能力，但能力 configure 通过 `readPorts.get(...)` 取用。 */
const platformReadPortEntries: readonly CapabilityReadPortsEntry[] = [
  {
    capabilityId: 'platform.sourceRegistry',
    readPorts: Object.freeze({ sourceCatalogEntries, providerSourceItems })
  },
  {
    capabilityId: 'platform.agentRoles',
    readPorts: Object.freeze({ roles: capabilityAgentRoles })
  }
]

export const capabilityAssemblyRuntime = createCapabilityAssembly(
  capabilityAssembly as unknown as readonly CapabilityAssemblyEntryWithRuntime[],
  [...capabilityReadPorts, ...platformReadPortEntries]
)

/**
 * 过渡期平台入口：先用生成清单做 fail-closed 校验；产品端口构建器尚未全部并入时，
 * 调用方可提供 legacyConfigureRuntime（仍由产品 bootstrap 负责本轮端口构建）。
 * `platformCapabilities` 里的能力先按统一端口 configure（产品 legacy 侧须已移除对应接线）；
 * 其余能力仍由 legacyConfigureRuntime 负责，直到逐个迁完。
 */
export async function runCapabilityAssembly(input: Readonly<{
  enabledCapabilities: readonly string[]
  ports?: Omit<CapabilityRuntimePorts, 'readPorts'>
  /** 已改收统一 `CapabilityRuntimePorts`、从产品 legacy 侧摘掉的能力 id。 */
  platformCapabilities?: readonly string[]
  legacyConfigureRuntime?: () => void | Promise<void>
  serviceRoutes?: readonly string[]
  jobRuntime?: JobRuntime
  productId?: string
}>): Promise<void> {
  const platformRequiredReads = input.legacyConfigureRuntime !== undefined
    ? new Set(input.platformCapabilities ?? [])
    : undefined
  const failures = capabilityAssemblyRuntime.validate(input.enabledCapabilities, input.serviceRoutes, platformRequiredReads)
  if (failures.length > 0) {
    throw new Error(`capability-assembly-invalid:${failures.map((failure) => JSON.stringify(failure)).join(',')}`)
  }
  if (
    input.ports !== undefined
    && input.productId !== undefined
    && input.serviceRoutes?.includes(provenanceMethods.explainFigure) === true
  ) {
    registerProvenanceIpc(input.ports.ipc.register, input.productId)
  }
  if (input.legacyConfigureRuntime !== undefined) {
    if (input.platformCapabilities !== undefined && input.platformCapabilities.length > 0) {
      if (input.ports === undefined) throw new Error('capability-assembly-ports-required')
      await capabilityAssemblyRuntime.configureCapabilities(
        input.enabledCapabilities,
        input.platformCapabilities,
        input.ports,
        input.serviceRoutes
      )
    }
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
