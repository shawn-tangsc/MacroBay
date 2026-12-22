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

/**
 * 生成物 `capabilityJobs` 里的一行：声明 + owner 能力；handler 若有模块引用，由生成物给出
 * 懒加载函数（生成器负责把 `./...` 映射为 `@capabilities/<id>/...`，平台不静态 import 能力包）。
 */
export type CapabilityJobRegistryEntry = CapabilityJobDeclaration & Readonly<{
  capabilityId: string
  loadHandler?: () => Promise<JobHandler>
}>

/** 平台装配表的一行：已解析的调度定义 + 已加载的 handler。 */
export type CapabilityJobRegistration = Readonly<{
  definition: ScheduledJobDefinition
  handler: JobHandler
}>
