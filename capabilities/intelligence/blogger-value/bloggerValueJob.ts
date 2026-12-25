import type { JobRuntime, ScheduledJobDefinition } from '@platform/jobs'

import { bloggerValueGatePolicy } from '../contracts/bloggerValueVerdict'
import { INTELLIGENCE_BLOGGER_VALUE_JOB } from '../jobs/jobIds'
import type { BloggerValueSweepSummary } from './bloggerValueTypes'

/**
 * 博主帖「信息价值」闸门 job（r55 §十二 / #4）：30 分钟一轮、常驻内部维护作业。
 *
 * 不随 x-bloggers 源禁用而停（停采后存量仍要判完/清完）；不提供开关。启动即 catch-up 一轮，
 * 之后按 `lastComplete` 间隔重挂；handler 的 `jobRunId` 作为本轮备份批次 id。
 */
export const BLOGGER_VALUE_JOB_TITLE = 'Judge blogger post value'
export const BLOGGER_VALUE_JOB_INTERVAL_MS = 30 * 60 * 1000

export function bloggerValueJobScheduleDefinition(): ScheduledJobDefinition {
  return {
    id: INTELLIGENCE_BLOGGER_VALUE_JOB,
    owner: 'capability',
    capabilityId: 'intelligence',
    handlerId: INTELLIGENCE_BLOGGER_VALUE_JOB,
    title: BLOGGER_VALUE_JOB_TITLE,
    audience: 'internal',
    trigger: { kind: 'interval', intervalMs: BLOGGER_VALUE_JOB_INTERVAL_MS, anchor: 'lastComplete' },
    payload: {}
  }
}

export function registerBloggerValueJob(
  jobRuntime: Pick<JobRuntime, 'registerHandler' | 'setSchedule' | 'removeSchedule'>,
  input: Readonly<{
    run: (batchId: string) => Promise<BloggerValueSweepSummary>
    log?: (level: 'info' | 'warn' | 'error', message: string, fields?: Readonly<Record<string, unknown>>) => void
  }>
): Readonly<{ dispose: () => void }> {
  jobRuntime.registerHandler(INTELLIGENCE_BLOGGER_VALUE_JOB, async (_payload, context) => {
    const summary = await input.run(context.jobRunId)
    await context.log({
      level: 'info',
      message: `Blogger value sweep: judged ${summary.judged} (keep ${summary.keep}, drop ${summary.drop}), `
        + `cleaned ${summary.cleaned}, pending ${summary.pending}, failed ${summary.failed}, exhausted ${summary.exhausted}`
    })
  })
  jobRuntime.setSchedule(bloggerValueJobScheduleDefinition())
  void input.run('startup-catch-up').catch((error) => {
    input.log?.('warn', 'Blogger value startup catch-up failed', {
      marker: 'mi.blogger-value',
      state: 'failed',
      reason: error instanceof Error ? error.message.slice(0, 160) : 'Error'
    })
  })
  return {
    dispose: () => {
      jobRuntime.removeSchedule(INTELLIGENCE_BLOGGER_VALUE_JOB)
    }
  }
}
