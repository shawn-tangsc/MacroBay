import type { JobRuntime } from '@platform/jobs'

import { createMonkeyDigestAgentTaskRunner } from '../application/monkeyDigestAgent'
import type { IntelligenceSelfRuntime } from '../application/intelligenceSelfRuntimeTypes'
import { bloggerValueGatePolicy } from '../contracts/bloggerValueVerdict'
import { xBloggerDedupeKey } from '../x-bloggers/xBloggersParser'
import { registerBloggerValueJob } from './bloggerValueJob'
import { runBloggerValueSweep } from './bloggerValueSweep'
import {
  EMPTY_BLOGGER_VALUE_SWEEP_SUMMARY,
  type BloggerValueDerivedPurgePort,
  type BloggerValueRawRemovalPort,
  type BloggerValueSweepSummary
} from './bloggerValueTypes'

/**
 * 博主帖「信息价值」闸门的运行时接线（r55 §十二）。
 *
 * 墨尾走既有 `createHotTopicsAgentTaskRunner`（runPrefix `monkey-blogger-value`）+ 进程级 bot 车道，
 * 与 lead 判定分开（不合并）；raw/派生删除按设计 §5 的接口形状从 `rawRecordStore`/`pipeline`
 * 取（数据源线未接时清理保持 pending，不误报完成）；lead 判定与 handoff 清理走 self runtime 的
 * 同一份 store。
 */
export function registerBloggerValueRuntime(input: Readonly<{
  jobRuntime: JobRuntime
  dataDir: string
  now: () => string
  log?: (level: 'info' | 'warn' | 'error', message: string, fields?: Readonly<Record<string, unknown>>) => void
  self: () => IntelligenceSelfRuntime | undefined
}>): Readonly<{ dispose: () => void }> {
  const laneLog = (event: string, fields: Readonly<Record<string, unknown>>): void => {
    input.log?.('warn', event, fields)
  }
  const tasks = createMonkeyDigestAgentTaskRunner({
    runPrefix: 'monkey-blogger-value',
    timeoutMs: bloggerValueGatePolicy.modelTimeoutMs,
    squadTaskKind: 'blogger-value',
    laneLog
  })
  const log = (level: 'info' | 'warn', message: string, fields: Readonly<Record<string, unknown>>): void => {
    input.log?.(level, message, fields)
  }
  const run = async (batchId: string): Promise<BloggerValueSweepSummary> => {
    const self = input.self()
    if (self === undefined) return EMPTY_BLOGGER_VALUE_SWEEP_SUMMARY
    const valueStore = self.bloggerValueStore
    if (valueStore === undefined) {
      log('warn', 'Blogger value sweep skipped', {
        marker: 'mi.blogger-value', state: 'unavailable', reason: 'value-store-unavailable'
      })
      return EMPTY_BLOGGER_VALUE_SWEEP_SUMMARY
    }
    return runBloggerValueSweep({
      now: input.now,
      dataDir: input.dataDir,
      valueStore,
      readRawRecord: (rawRecordId) => self.rawRecordStore.getRawRecord(rawRecordId),
      findCurrentRawRecord: (postId) =>
        self.rawRecordStore.findBySourceDedupeKey(bloggerValueGatePolicy.rawSourceId, xBloggerDedupeKey(postId)),
      readPayloadBody: (record) => self.rawRecordStore.readPayloadBody(record),
      rawRemoval: self.rawRecordStore as unknown as BloggerValueRawRemovalPort,
      derivedPurge: self.pipeline as unknown as BloggerValueDerivedPurgePort,
      leadJudgmentStore: self.leadJudgmentStore,
      handoffStore: self.monkeyHandoffStore,
      ...(self.bloggerMetricsStore === undefined ? {} : { metricsStore: self.bloggerMetricsStore }),
      listRawRecords: () => self.rawRecordStore.listBySourceId(bloggerValueGatePolicy.rawSourceId),
      ask: tasks.ask,
      runTask: tasks.run,
      batchId,
      log
    })
  }
  return registerBloggerValueJob(input.jobRuntime, {
    run,
    ...(input.log === undefined ? {} : { log: input.log })
  })
}
