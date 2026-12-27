import type { CapabilityRuntimePorts } from '@platform/capability-registry/runtimePorts'
import type { JobRuntime } from '@platform/jobs'

import type { IntelligenceSelfRuntime } from '../application/intelligenceSelfRuntimeTypes'
import { createBloggerValueVisibility } from '../blogger-value/bloggerValueVisibility'
import { bloggerGrowthThresholds } from '../contracts/bloggerMetrics'
import { resolveXBloggerWhitelist } from '../contracts/xBloggerWhitelist'
import { INTELLIGENCE_BLOGGER_GROWTH_JOB } from '../jobs/jobIds'
import { xBloggerDedupeKey } from '../x-bloggers/xBloggersParser'
import { bloggerRawPostOf } from '../x-bloggers/bloggerRawPost'
import { runBloggerHighGrowth, type BloggerHighGrowthRunResult } from './bloggerHighGrowthJob'

export function registerBloggerHighGrowthRuntime(input: Readonly<{
  jobRuntime: JobRuntime
  ports: Pick<CapabilityRuntimePorts, 'now' | 'log' | 'notifications'>
  self: () => IntelligenceSelfRuntime | undefined
}>): Readonly<{ run: () => Promise<BloggerHighGrowthRunResult>; dispose: () => void }> {
  const log = (level: 'info' | 'warn', message: string, fields: Readonly<Record<string, unknown>>): void => {
    input.ports.log?.(level, message, { marker: 'mi.blogger-growth-push', ...fields })
  }
  const run = (): Promise<BloggerHighGrowthRunResult> => runBloggerHighGrowth({
    now: input.ports.now ?? (() => new Date().toISOString()),
    metricsStore: () => input.self()?.bloggerMetricsStore,
    visibility: () => {
      const self = input.self()
      if (self === undefined) throw new Error('intelligence-runtime-unavailable')
      return createBloggerValueVisibility({
        valueStore: self.bloggerValueStore,
        rawRecordStore: self.rawRecordStore
      })
    },
    ...(input.ports.notifications === undefined ? {} : { submitNotification: input.ports.notifications.submit }),
    readRawBloggerPost: (postId) => {
      const self = input.self()
      if (self === undefined) return undefined
      try {
        const record = self.rawRecordStore.findBySourceDedupeKey('x-bloggers', xBloggerDedupeKey(postId))
        if (record === undefined) return undefined
        const post = bloggerRawPostOf(record, (entry) => self.rawRecordStore.readPayloadBody(entry))
        return post === undefined
          ? undefined
          : {
              text: post.text,
              textState: post.textState,
              url: post.url,
              ...(post.displayName === undefined ? {} : { displayName: post.displayName })
            }
      } catch {
        return undefined
      }
    },
    readWhitelist: () => {
      const self = input.self()
      const whitelist = self?.ipc.xBloggerWhitelist
      if (whitelist === undefined) return undefined
      return resolveXBloggerWhitelist({ read: whitelist.readResult(), defaults: whitelist.defaults() })
    },
    log
  })

  input.jobRuntime.registerHandler(INTELLIGENCE_BLOGGER_GROWTH_JOB, async (_payload, context) => {
    const result = await run()
    await context.log({
      level: 'info',
      message: `Blogger high-growth: evaluated=${result.evaluated} phoneSent=${result.phoneSent}`
        + ` phonePending=${result.phonePending} phoneFailed=${result.phoneFailed} weMediaTriggered=${result.weMediaTriggered}`
    })
  })

  input.jobRuntime.setSchedule({
    id: INTELLIGENCE_BLOGGER_GROWTH_JOB,
    owner: 'capability',
    capabilityId: 'intelligence',
    handlerId: INTELLIGENCE_BLOGGER_GROWTH_JOB,
    title: 'Notify blogger post high growth',
    audience: 'internal',
    trigger: { kind: 'interval', intervalMs: bloggerGrowthThresholds.jobIntervalMs, anchor: 'lastComplete' },
    payload: {}
  })
  return {
    run,
    dispose: () => input.jobRuntime.removeSchedule(INTELLIGENCE_BLOGGER_GROWTH_JOB)
  }
}
