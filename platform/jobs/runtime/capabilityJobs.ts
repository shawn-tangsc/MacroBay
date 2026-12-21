import type { JobRuntime } from './jobRuntime'
import type { CapabilityJobRegistration } from '../contracts/capabilityJobs'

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
