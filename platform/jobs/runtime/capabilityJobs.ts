import type { JobRuntime } from './jobRuntime'
import type { CapabilityJobRegistration, CapabilityJobRegistryEntry } from '../contracts/capabilityJobs'
import type { JobAudience, JobOwner, JobTrigger, ScheduledJobDefinition } from '../contracts/jobTypes'
import type { JobTitle } from './jobTitle'

/** 按能力声明注册 job：handler 与 schedule 一次挂到 `JobRuntime`；启用/停用只走 `applySchedules`。 */
export function registerCapabilityJobs(
  jobRuntime: JobRuntime,
  jobs: readonly CapabilityJobRegistration[]
): Readonly<{
  definitions: readonly CapabilityJobRegistration['definition'][]
  applySchedules: (enabled: boolean) => void
}> {
  const definitions = jobs.map(job => job.definition)
  for (const job of jobs) jobRuntime.registerHandler(job.definition.handlerId, job.handler)
  return {
    definitions,
    applySchedules: (enabled) => {
      for (const definition of definitions) {
        if (enabled) jobRuntime.setSchedule(definition)
        else jobRuntime.removeSchedule(definition.id)
      }
    }
  }
}

/** 平台装配给能力 job 声明补的默认值（能力声明只写业务字段，产品身份由平台端口注入）。 */
export type CapabilityJobRegistrationDefaults = Readonly<{
  owner?: JobOwner
  productId?: string
  audience?: JobAudience
  trigger?: JobTrigger
  title?: JobTitle
  payload?: unknown
}>

/** 一条能力 job 声明 → `JobRuntime` 可调度的定义；缺省字段只在缺省时兜底。 */
export function capabilityJobDefinitionOf(
  entry: CapabilityJobRegistryEntry,
  defaults: CapabilityJobRegistrationDefaults = {}
): ScheduledJobDefinition {
  return {
    id: entry.id,
    owner: defaults.owner ?? 'product',
    ...(defaults.productId === undefined ? {} : { productId: defaults.productId }),
    handlerId: entry.handlerId ?? entry.id,
    title: entry.title ?? defaults.title ?? entry.id,
    trigger: entry.trigger ?? defaults.trigger ?? { kind: 'manual' },
    payload: entry.payload ?? defaults.payload ?? {},
    audience: entry.audience ?? defaults.audience ?? 'user',
    ...(entry.timeoutMs === undefined ? {} : { timeoutMs: entry.timeoutMs }),
    ...(entry.retryPolicy === undefined ? {} : { retryPolicy: entry.retryPolicy }),
    ...(entry.concurrencyKey === undefined ? {} : { concurrencyKey: entry.concurrencyKey })
  }
}

export type CapabilityJobDeclarationResolution = Readonly<{
  registrations: readonly CapabilityJobRegistration[]
  /** 启用能力里没有 handler 加载器的 job id（声明只作登记/展示时会出现）。 */
  skippedJobIds: readonly string[]
}>

/**
 * 按启用能力解析生成的 `capabilityJobs`：只加载已启用能力的声明；没有 handler 加载器的声明跳过并记下 job id，
 * 不伪造 handler、不静默忘掉（调用方可以据此核对）。
 */
export async function resolveCapabilityJobRegistrations(
  entries: readonly CapabilityJobRegistryEntry[],
  enabledCapabilityIds: readonly string[],
  defaults: CapabilityJobRegistrationDefaults = {}
): Promise<CapabilityJobDeclarationResolution> {
  const enabled = new Set(enabledCapabilityIds)
  const registrations: CapabilityJobRegistration[] = []
  const skippedJobIds: string[] = []
  for (const entry of entries) {
    if (!enabled.has(entry.capabilityId)) continue
    if (entry.loadHandler === undefined) {
      skippedJobIds.push(entry.id)
      continue
    }
    registrations.push({
      definition: capabilityJobDefinitionOf(entry, defaults),
      handler: await entry.loadHandler()
    })
  }
  return { registrations, skippedJobIds }
}

/** 解析并注册启用能力的 job 声明；返回与 `registerCapabilityJobs` 相同的调度控制句柄。 */
export async function registerDeclaredCapabilityJobs(
  jobRuntime: JobRuntime,
  entries: readonly CapabilityJobRegistryEntry[],
  enabledCapabilityIds: readonly string[],
  defaults: CapabilityJobRegistrationDefaults = {}
): Promise<Readonly<{
  registrations: readonly CapabilityJobRegistration[]
  skippedJobIds: readonly string[]
  definitions: readonly CapabilityJobRegistration['definition'][]
  applySchedules: (enabled: boolean) => void
}>> {
  const resolved = await resolveCapabilityJobRegistrations(entries, enabledCapabilityIds, defaults)
  return {
    ...resolved,
    ...registerCapabilityJobs(jobRuntime, resolved.registrations)
  }
}
