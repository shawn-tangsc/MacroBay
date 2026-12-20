import type { JobRuntime } from '@platform/jobs'

import { INTELLIGENCE_RECOVER_PENDING_RAW_RECORDS_JOB } from '../contracts/jobIds'

/**
 * 定时回捞：没有新采集时，归一化队列也要自己往前走（0.4.5 #44，用户 2026-11-22 拍板）。
 *
 * 事故（2026-11-22）：归一化只在两种时机触发——应用启动那一次，或该源本次采集真的写进了新
 * 原始记录（`sourceCollectionRun.ts:135` 的 `appended > 0`）。于是「采集全部命中去重」的时段里
 * 队列完全不动：实测 121 条新闻停在 `received`，按每轮 20 条要再启动 6 次才清完，读者不重启就
 * 一直看不到这批新闻，而且没有任何报错。
 *
 * 周期取 10 分钟的理由：一轮最多 20 条新闻（每条要抓正文、可能调模型），10 分钟一轮的上限是
 * 120 条/小时，远高于新闻的产生速度（实测一天 26～32 条）；再密只是空跑与运行记录噪音。
 */
export const RAW_RECORD_RECOVERY_INTERVAL_MS = 10 * 60_000

/** 一次归一化回捞的产出形状：只收本作业需要的字段，管道本体不进这个模块。 */
export type RawRecordRecoveryRunResult = Readonly<{
  processedCount: number
  failedCount: number
  staleNewsCount: number
  staleReceivedCount: number
  queuedJobs: readonly string[]
  newItemIds: readonly string[]
  backfillItemIds: readonly string[]
}>

export type RawRecordRecoveryDeps = Readonly<{
  normalizeRawRecords: (input: Record<string, never>) => Promise<RawRecordRecoveryRunResult>
  /**
   * 待归一化的原始记录条数，与 `selectNormalizationBatch` 读的是同一个队列
   * （`rawRecordStore.listUnprocessed`，已按 owner 与 `received/parsed` 过滤）。
   *
   * 省略时不早退：**「量不出来」不等于「队列是空的」**——宁可空跑一轮，也不许把回捞静默关掉。
   */
  pendingRawRecordCount?: () => number
}>

/** 调度定义与下游入队都带注册方身份：产品 id、定义 id、标题与作业标题归装配方。 */
export type RawRecordRecoveryRegistration = Readonly<{
  productId: string
  definitionId: string
  title: Readonly<Record<string, string>>
  enqueueJobs: (
    jobRuntime: Pick<JobRuntime, 'enqueueDefinition'>,
    jobIds: readonly string[],
    payload: Record<string, unknown>
  ) => Promise<void>
}>

export function rawRecordRecoveryDefinition(
  registration: Pick<RawRecordRecoveryRegistration, 'productId' | 'definitionId' | 'title'>
): Readonly<Record<string, unknown>> {
  return {
    id: registration.definitionId,
    owner: 'product' as const,
    productId: registration.productId,
    handlerId: INTELLIGENCE_RECOVER_PENDING_RAW_RECORDS_JOB,
    // 作业名必须双语：运行日志与定时任务页直接显示它，单写英文等于界面上出现内部名。
    title: registration.title,
    audience: 'internal' as const,
    trigger: { kind: 'interval' as const, intervalMs: RAW_RECORD_RECOVERY_INTERVAL_MS, anchor: 'lastComplete' as const },
    payload: {}
  }
}

export function registerRawRecordRecoveryJob(
  jobRuntime: Pick<JobRuntime, 'registerHandler' | 'setSchedule' | 'enqueueDefinition'>,
  deps: RawRecordRecoveryDeps,
  registration: RawRecordRecoveryRegistration
): void {
  jobRuntime.registerHandler(INTELLIGENCE_RECOVER_PENDING_RAW_RECORDS_JOB, async (_payload, context) => {
    // 先问一句「有没有活」：队列空时连解析都不进，不抓正文、不花模型调用。
    if ((deps.pendingRawRecordCount?.() ?? 1) === 0) return
    const result = await deps.normalizeRawRecords({})
    await registration.enqueueJobs(jobRuntime, result.queuedJobs, {
      newItemIds: result.newItemIds,
      ...(result.backfillItemIds.length > 0 ? { backfillItemIds: result.backfillItemIds } : {})
    })
    await context.log({
      level: result.failedCount > 0 || result.staleNewsCount > 0 ? 'warn' : 'info',
      message: `Recovered pending raw records: ${result.processedCount} processed, ${result.failedCount} failed, `
        + `${result.staleNewsCount} news pending over 24h, ${result.staleReceivedCount} records pending over 24h.`
    })
  })
  // 没有调度能力的运行时（测试夹具、纯队列）仍然能注册 handler，只是不会被周期触发。
  if (typeof jobRuntime.setSchedule === 'function') {
    jobRuntime.setSchedule(rawRecordRecoveryDefinition(registration) as never)
  }
}
