import type { JobRuntime, ScheduledJobDefinition } from '@platform/jobs'

import { INTELLIGENCE_DAILY_DIGEST_JOB } from '../jobs/jobIds'
import { newsDailyDigestPolicy } from '../contracts/newsDailyDigest'
import {
  localDateTimeOf,
  runNewsDailyDigest,
  type NewsDailyDigestRunResult,
  type NewsDailyDigestSources,
  type NewsDailyDigestTrigger
} from './newsDailyDigestRunner'

/**
 * 每日「申猴情报摘要」的调度（r57 P1；产品 PRD §3.3）。
 *
 * 走 `@platform/jobs` 的 cron：每天 20:00 读者设置时区（不提供自定义时间设置）。
 * 平台 cron 不会重放错过的时段；这里补「错过只补最新一期」：启动/换时区时若读者本地已过 20:00
 * 且今天这一期没有记录，就跑一次；更早的日期不补（不批量补历史）。
 * 幂等由 runner 的 `(localDate, timeZone)` 记录负责，重跑不重发。
 */
export const NEWS_DAILY_DIGEST_JOB_TITLE = 'Send the daily intelligence digest'

export function newsDailyDigestScheduleDefinition(timeZone: string): ScheduledJobDefinition {
  return {
    id: INTELLIGENCE_DAILY_DIGEST_JOB,
    owner: 'capability',
    capabilityId: 'intelligence',
    handlerId: INTELLIGENCE_DAILY_DIGEST_JOB,
    title: NEWS_DAILY_DIGEST_JOB_TITLE,
    audience: 'internal',
    trigger: {
      kind: 'cron',
      expression: `${newsDailyDigestPolicy.scheduleMinute} ${newsDailyDigestPolicy.scheduleHour} * * *`,
      timezone: timeZone
    },
    payload: {}
  }
}

export type NewsDailyDigestJobInput = Readonly<{
  sources: NewsDailyDigestSources
  onSettingsCommitted?: (listener: (change: Readonly<{ changedKeys: readonly string[] }>) => void) => () => void
}>

export function registerNewsDailyDigestJob(
  jobRuntime: Pick<JobRuntime, 'registerHandler' | 'setSchedule' | 'removeSchedule'>,
  input: NewsDailyDigestJobInput
): Readonly<{ dispose: () => void }> {
  const log = (level: 'info' | 'warn', message: string, fields: Readonly<Record<string, unknown>>): void => {
    input.sources.log?.(level, message, { marker: 'mi.monkey-daily-digest', ...fields })
  }
  const run = (trigger: NewsDailyDigestTrigger): Promise<NewsDailyDigestRunResult> =>
    runNewsDailyDigest(input.sources, { trigger })

  jobRuntime.registerHandler(INTELLIGENCE_DAILY_DIGEST_JOB, async (_payload, context) => {
    const result = await run('scheduled')
    const reason = 'reasonCode' in result ? result.reasonCode : undefined
    await context.log({
      level: result.state === 'failed' ? 'warn' : 'info',
      message: `Monkey daily digest: ${result.state}${reason === undefined ? '' : ` (${reason})`}`
    })
  })

  const schedule = (): void => {
    try {
      jobRuntime.setSchedule(newsDailyDigestScheduleDefinition(input.sources.getTimeZone()))
    } catch (error) {
      log('warn', 'Monkey daily digest schedule failed', {
        state: 'failed',
        reason: error instanceof Error ? error.message.slice(0, 160) : 'Error'
      })
    }
  }

  /** 错过只补最新一期：读者本地已过 20:00 且今天没有记录时跑一次；更早日期不补。 */
  const catchUp = async (): Promise<void> => {
    try {
      const local = localDateTimeOf(input.sources.now(), input.sources.getTimeZone())
      if (local === undefined) return
      if (local.hour < newsDailyDigestPolicy.scheduleHour) return
      await run('catch-up')
    } catch (error) {
      log('warn', 'Monkey daily digest catch-up failed', {
        state: 'failed',
        reason: error instanceof Error ? error.message.slice(0, 160) : 'Error'
      })
    }
  }

  schedule()
  const off = input.onSettingsCommitted?.((change) => {
    if (!change.changedKeys.includes('timeZone')) return
    schedule()
    void catchUp()
  })
  void catchUp()
  return {
    dispose: () => {
      off?.()
      jobRuntime.removeSchedule(INTELLIGENCE_DAILY_DIGEST_JOB)
    }
  }
}
