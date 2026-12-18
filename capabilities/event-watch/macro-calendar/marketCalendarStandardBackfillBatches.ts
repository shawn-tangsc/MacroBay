import type { DatabaseSync } from 'node:sqlite'

import { dualWriteMeasureRows } from './marketCalendarStandardDualWrite'
import {
  planStandardRowsFromObservations, reportWriteFailure, type StandardBackfillReport
} from './marketCalendarStandardBackfill'

/**
 * **分批回填**（2026-12-18）：把「写标准表」拆成小批，**批与批之间让出主循环**。
 *
 * 为什么必须分：真库副本实测整轮回填 11.3 秒、`main.event-loop-lag` 同时 11.3 秒——一个事务写
 * 1500 行时界面整段卡住（用户报「有 AI 动时卡」的一处根因）。规划仍是同步的（只读观测、排行），
 * 写按批各是一个事务；批间 `await` 一拍，主循环能跑定时器与 IPC。
 *
 * 三条边界：
 * 1. **语义不变**：行级 upsert 幂等、水位线仍只在整轮成功后推进（由调用方管），中途失败重跑同一批
 *    只是再 upsert 一次；不新增任何写入路径。
 * 2. **批间失败不丢已写行**：每批独立提交，这正是要的——进度留下来，下一轮从水位重算。
 * 3. **写入层只在整轮结束后记一笔**：`reportWriteFailure` 用聚合计数调一次，健康记录不因分批变多。
 */
export const standardBackfillBatchPolicy = Object.freeze({
  /** 一批多少行：真库副本实测 200 行是一个够短的主线程块，又不至于把提交拆得太碎。 */
  rowsPerBatch: 200
})

export type BatchedStandardBackfillReport = StandardBackfillReport & Readonly<{
  /** 这一轮分了几批写。 */
  chunks: number
  /** 最长一批的耗时：判据用它（超过阈值就该把批再调小）。 */
  maxChunkMs: number
}>

export type BatchedStandardBackfillInput = Parameters<typeof planStandardRowsFromObservations>[1] & Readonly<{
  /** 覆盖批大小（用例注入；生产用 `standardBackfillBatchPolicy.rowsPerBatch`）。 */
  rowsPerBatch?: number
  /** 让出主循环的方式（用例注入计数；生产默认 `setImmediate`）。 */
  yieldToLoop?: () => Promise<void>
  /** 每一批之后叫一次（日志/诊断用）。 */
  onChunk?: (info: Readonly<{ index: number; rows: number; durationMs: number }>) => void
}>

const defaultYieldToLoop = (): Promise<void> => new Promise<void>((resolve) => { setImmediate(resolve) })

export async function backfillStandardRowsFromObservationsInBatches(
  database: DatabaseSync,
  input?: BatchedStandardBackfillInput
): Promise<BatchedStandardBackfillReport> {
  const rowsPerBatch = Math.max(1, Math.floor(input?.rowsPerBatch ?? standardBackfillBatchPolicy.rowsPerBatch))
  const yieldToLoop = input?.yieldToLoop ?? defaultYieldToLoop
  const plan = planStandardRowsFromObservations(database, input)
  const write = input?.write ?? true
  if (!write || plan.rows.length === 0) {
    return { ...plan.report, written: 0, skippedUnchanged: 0, chunks: 0, maxChunkMs: 0 }
  }
  let written = 0
  let skippedUnchanged = 0
  let failed = 0
  let firstErrorCode: 'standard-write-failed' | 'value-shape-rejected' | undefined
  let firstErrorMessage: string | undefined
  let chunks = 0
  let maxChunkMs = 0
  for (let offset = 0; offset < plan.rows.length; offset += rowsPerBatch) {
    const rows = plan.rows.slice(offset, offset + rowsPerBatch)
    const startedAt = Date.now()
    const counts = dualWriteMeasureRows(database, {
      providerId: plan.providerId, parserVersion: 'backfill-from-observations-v1',
      observedAt: plan.observedAt, rows: rows as never
    })
    const durationMs = Date.now() - startedAt
    chunks += 1
    maxChunkMs = Math.max(maxChunkMs, durationMs)
    written += counts.written
    skippedUnchanged += counts.skippedUnchanged
    failed += counts.failed
    firstErrorCode ??= counts.firstErrorCode
    firstErrorMessage ??= counts.firstErrorMessage
    input?.onChunk?.({ index: chunks, rows: rows.length, durationMs })
    // 最后一批也按期让出：调用方常在采集回调里调它，让出保证这一轮之后定时器能排上。
    await yieldToLoop()
  }
  // 失败记账只认「失败几行 + 第一个码」：健康记录不因分批变多，聚合后仍是一次。
  reportWriteFailure(input?.writeLayer, input?.log, plan.providerId, {
    failed,
    ...(firstErrorCode === undefined ? {} : { firstErrorCode }),
    ...(firstErrorMessage === undefined ? {} : { firstErrorMessage })
  }, plan.observedAt)
  return { ...plan.report, written, skippedUnchanged, chunks, maxChunkMs }
}
