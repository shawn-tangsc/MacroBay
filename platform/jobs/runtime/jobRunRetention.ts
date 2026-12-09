import type { JobRunSqliteRepository, JobRunRetentionSweep } from './jobRunSqliteRepository'

/**
 * Retention policy for the platform job ledger.
 *
 * `job_runs` grows with every scheduled tick of every collector, so the ledger is
 * the largest single file the product writes. Detail is kept for a bounded window
 * because that is what troubleshooting needs; beyond it the information worth
 * keeping is the per-day outcome, which is far smaller.
 *
 * 三个数字的出处（2026-12-09 核）：
 * - `detailRetentionDays: 30` 是**代码里的当前值，不是用户拍板过的产品口径**——没有任何
 *   用户原话或需求稿定过 30 天；它当初是按「排障够用」取的实现值。要改它需要用户拍板。
 * - 别把这个 30 天和 `platform/desktop/main/taskAutomationMaintenance.ts` 里的 365 天混成
 *   一个数：那个 365 管的是**任务自动化的运行记录**（`agent_task_run_logs` 与变更审计），
 *   不碰 `job_runs`。两张表两个保留期，各有各的消费者。
 * - `maxBatchesPerSweep` 是**启动期预算**，不是保留期：一次启动最多删这么多批就停手，
 *   剩下的记进日志、下次启动继续。见 `sweepJobRunRetention`。
 */
export const jobRunRetentionPolicy = Object.freeze({
  detailRetentionDays: 30,
  batchLimit: 500,
  /**
   * 一次启动最多跑这么多批（500 × 20 = 1 万行）。
   *
   * 为什么要有上限：写入侧每天新增约 1.2 万行，只删一批（500）等于保留期永远不会生效；
   * 但一次清空整个表会在启动期长时间占住主线程。1 万行 ≈ 20 批，每批之后让一次事件循环，
   * 实测总耗时几十毫秒级。超出的部分不丢：`remaining` 记进日志，下次启动接着清。
   */
  maxBatchesPerSweep: 20,
  sweepIntervalMs: 24 * 60 * 60_000
})

export type JobRunRetentionResult = JobRunRetentionSweep & Readonly<{
  cutoff: string
  /** True when the policy window is misconfigured and nothing was removed. */
  skipped: boolean
}>

/** 一次启动的完整清理结果。 */
export type JobRunRetentionBudgetResult = Readonly<{
  cutoff: string
  /** 这一轮启动实际删掉的行数。 */
  deletedRuns: number
  /** 实际跑了几批。 */
  rounds: number
  /**
   * 预算用完时仍早于 `cutoff` 的行数。
   *
   * **清干净时这个字段不出现**（不是 0）：没有剩余是算出来的事实，而「删到上限、还剩多少」
   * 才是需要报的数；两者混成一个 0 会让「被预算截断」看起来像「已清空」。
   */
  remaining?: number
  skipped: boolean
}>

/** 清理日志的注入点：事件名固定在这里，调用方只提供写日志的函数。 */
export type JobRunRetentionLog = (
  level: 'info',
  event: 'job-runs.retention',
  fields: Readonly<{ deleted: number; rounds: number; remaining?: number }>
) => void

/**
 * Removes job run details older than the retention window.
 *
 * Old runs are first folded into `job_run_daily_aggregates`, then deleted, so the
 * daily counts survive the detail. The fold is additive per `(day, definitionId)`,
 * which makes repeated sweeps safe: each run is counted exactly once because it is
 * removed in the same transaction that counts it.
 *
 * 这是**单批**原语：一次调用删一批（默认 500）。要「一次启动清到预算」用
 * `sweepJobRunRetention`，它在这个原语外面加预算与让出。
 */
export function runJobRunRetention(input: Readonly<{
  store: Pick<JobRunSqliteRepository, 'purgeRunsOlderThan'>
  now?: () => string
  batchLimit?: number
}>): JobRunRetentionResult {
  const now = (input.now ?? (() => new Date().toISOString()))()
  const { detailRetentionDays } = jobRunRetentionPolicy
  const batchLimit = input.batchLimit ?? jobRunRetentionPolicy.batchLimit
  if (detailRetentionDays <= 0 || batchLimit <= 0) return { cutoff: now, deletedRuns: 0, hasMore: false, skipped: true }
  const cutoff = new Date(Date.parse(now) - detailRetentionDays * 24 * 60 * 60_000).toISOString()
  const sweep = input.store.purgeRunsOlderThan(cutoff, batchLimit)
  return { ...sweep, cutoff, skipped: false }
}

/**
 * 一次启动内的完整清理：按批删，直到没有剩余或到达预算。
 *
 * 为什么必须循环：`purgeRunsOlderThan` 一次只删一批，而 `hasMore` 过去没有任何消费者——
 * 结果是一次启动只删 500 行，写入侧每天 1.2 万行，保留期只能靠「dev 反复重启」维持。
 * 为什么必须有上限：不设上限就是「一次清空整个表」，启动期会把主线程按住不放。
 *
 * 每一批之间让一次事件循环（默认 `setImmediate`），所以清 1 万行的过程不会把窗口卡住；
 * 到达预算且仍有剩余时 `remaining` 记实际行数并写日志，**不静默截断**。
 *
 * 幂等：聚合与删除同事务，同一行不会被计两次；中途失败时已经提交的批次算数，下一轮接着清。
 */
export async function sweepJobRunRetention(input: Readonly<{
  store: Pick<JobRunSqliteRepository, 'purgeRunsOlderThan' | 'countRunsOlderThan'>
  now?: () => string
  batchLimit?: number
  maxRounds?: number
  log?: JobRunRetentionLog
  yieldBetweenRounds?: () => Promise<void>
}>): Promise<JobRunRetentionBudgetResult> {
  const now = (input.now ?? (() => new Date().toISOString()))()
  const { detailRetentionDays } = jobRunRetentionPolicy
  const batchLimit = input.batchLimit ?? jobRunRetentionPolicy.batchLimit
  const maxRounds = Math.max(1, input.maxRounds ?? jobRunRetentionPolicy.maxBatchesPerSweep)
  if (detailRetentionDays <= 0 || batchLimit <= 0) {
    return { cutoff: now, deletedRuns: 0, rounds: 0, skipped: true }
  }
  const cutoff = new Date(Date.parse(now) - detailRetentionDays * 24 * 60 * 60_000).toISOString()
  const yieldBetweenRounds = input.yieldBetweenRounds ?? (() => new Promise<void>((resolve) => setImmediate(resolve)))

  let deletedRuns = 0
  let rounds = 0
  let hasMore = true
  while (hasMore && rounds < maxRounds) {
    const sweep = input.store.purgeRunsOlderThan(cutoff, batchLimit)
    deletedRuns += sweep.deletedRuns
    rounds += 1
    // 一批填满上限才可能有下一批；删了 0 行却说「还有」是库被别处清过，不该再空转。
    hasMore = sweep.hasMore && sweep.deletedRuns > 0
    if (hasMore && rounds < maxRounds) await yieldBetweenRounds()
  }

  const remaining = hasMore ? input.store.countRunsOlderThan(cutoff) : undefined
  input.log?.('info', 'job-runs.retention', {
    deleted: deletedRuns,
    rounds,
    ...(remaining === undefined ? {} : { remaining })
  })
  return { cutoff, deletedRuns, rounds, ...(remaining === undefined ? {} : { remaining }), skipped: false }
}

/**
 * Runs the retention sweep now and then daily.
 *
 * The sweep is best-effort by design: a failure is swallowed because losing one
 * pass costs nothing (each sweep is idempotent and the next one resumes), while a
 * thrown error inside a startup timer could take the host down.
 */
export function scheduleJobRunRetention(
  store: Pick<JobRunSqliteRepository, 'purgeRunsOlderThan' | 'countRunsOlderThan'>,
  options: {
    setInterval?: (callback: () => void, intervalMs: number) => ReturnType<typeof setInterval>
    clearInterval?: (timer: ReturnType<typeof setInterval>) => void
    log?: JobRunRetentionLog
    yieldBetweenRounds?: () => Promise<void>
    now?: () => string
    batchLimit?: number
    maxRounds?: number
  } = {}
): () => void {
  const run = () => {
    void sweepJobRunRetention({
      store,
      ...(options.log === undefined ? {} : { log: options.log }),
      ...(options.yieldBetweenRounds === undefined ? {} : { yieldBetweenRounds: options.yieldBetweenRounds }),
      ...(options.now === undefined ? {} : { now: options.now }),
      ...(options.batchLimit === undefined ? {} : { batchLimit: options.batchLimit }),
      ...(options.maxRounds === undefined ? {} : { maxRounds: options.maxRounds })
    }).catch(() => {
      // 下一轮继续：聚合与删除同事务，半途失败不会留下「删了没计数」的行。
    })
  }
  run()
  const setTimer = options.setInterval ?? setInterval
  const clearTimer = options.clearInterval ?? clearInterval
  const timer = setTimer(run, jobRunRetentionPolicy.sweepIntervalMs)
  return () => clearTimer(timer)
}
