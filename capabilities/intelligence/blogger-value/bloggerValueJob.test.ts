import { describe, expect, it, vi } from 'vitest'

import type { JobContext, JobHandler, ScheduledJobDefinition } from '@platform/jobs'

import { intelligenceCapabilityManifest } from '../capability.manifest'
import { INTELLIGENCE_BLOGGER_VALUE_JOB } from '../jobs/jobIds'
import { bloggerValueJobScheduleDefinition, registerBloggerValueJob } from './bloggerValueJob'
import { EMPTY_BLOGGER_VALUE_SWEEP_SUMMARY } from './bloggerValueTypes'

function fakeJobRuntime() {
  const handlers = new Map<string, JobHandler>()
  const schedules = new Map<string, ScheduledJobDefinition>()
  return {
    handlers,
    schedules,
    jobRuntime: {
      registerHandler: (id: string, handler: JobHandler) => { handlers.set(id, handler) },
      setSchedule: (definition: ScheduledJobDefinition) => { schedules.set(definition.id, definition) },
      removeSchedule: (id: string) => { schedules.delete(id) }
    }
  }
}

const context = (log = vi.fn(async () => undefined)): JobContext => ({
  jobRunId: 'run-value-1',
  signal: new AbortController().signal,
  log,
  progress: async () => undefined
})

describe('博主帖信息价值闸门 job', () => {
  it('声明与调度：manifest 有本 job；30 分钟 interval、内部维护作业、lastComplete 锚点', () => {
    expect(intelligenceCapabilityManifest.jobs?.some((job) => job.id === INTELLIGENCE_BLOGGER_VALUE_JOB)).toBe(true)
    expect(INTELLIGENCE_BLOGGER_VALUE_JOB).toBe('market-intelligence.judgeBloggerPostValue')
    expect(bloggerValueJobScheduleDefinition()).toMatchObject({
      id: INTELLIGENCE_BLOGGER_VALUE_JOB,
      owner: 'capability',
      capabilityId: 'intelligence',
      handlerId: INTELLIGENCE_BLOGGER_VALUE_JOB,
      audience: 'internal',
      trigger: { kind: 'interval', intervalMs: 30 * 60 * 1000, anchor: 'lastComplete' },
      payload: {}
    })
  })

  it('handler 用 jobRunId 作批次 id 跑一轮并写摘要日志；启动即 catch-up 一轮；dispose 移除调度', async () => {
    const { handlers, jobRuntime, schedules } = fakeJobRuntime()
    const run = vi.fn(async () => EMPTY_BLOGGER_VALUE_SWEEP_SUMMARY)
    const handle = registerBloggerValueJob(jobRuntime, { run })
    expect(schedules.has(INTELLIGENCE_BLOGGER_VALUE_JOB)).toBe(true)
    // 启动 catch-up 一轮（异步触发）。
    await vi.waitFor(() => expect(run).toHaveBeenCalledWith('startup-catch-up'))
    const log = vi.fn(async () => undefined)
    await handlers.get(INTELLIGENCE_BLOGGER_VALUE_JOB)!({}, context(log))
    expect(run).toHaveBeenCalledWith('run-value-1')
    expect(log).toHaveBeenCalledWith(expect.objectContaining({
      level: 'info',
      message: expect.stringContaining('Blogger value sweep')
    }))
    handle.dispose()
    expect(schedules.has(INTELLIGENCE_BLOGGER_VALUE_JOB)).toBe(false)
  })
})
