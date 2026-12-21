import type { JobAudience, JobHandler, JobTrigger, RetryPolicy, ScheduledJobDefinition } from './jobTypes'
import type { JobTitle } from '../runtime/jobTitle'

/**
 * 能力 manifest 的 job 声明（构建期生成 `capabilities/generated/capabilityJobs.ts`）。
 * 平台不认识具体 job，只消费能力声明的调度形状与 handler 引用。
 */
export type CapabilityJobDeclaration = Readonly<{
  id: string
  title?: JobTitle
  audience?: JobAudience
  trigger?: JobTrigger
  handler?: string | Readonly<{ module: string; export: string }>
  handlerId?: string
  timeoutMs?: number
  retryPolicy?: RetryPolicy
  concurrencyKey?: string
  payload?: unknown
}>

export type CapabilityJobRegistryEntry = CapabilityJobDeclaration & Readonly<{ capabilityId: string }>

/** 平台装配表的一行：已解析的调度定义 + 已加载的 handler。 */
export type CapabilityJobRegistration = Readonly<{
  definition: ScheduledJobDefinition
  handler: JobHandler
}>
