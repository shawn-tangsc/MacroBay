import type { DatabaseSync } from 'node:sqlite'

import type { JobDefinition, JobRuntime } from '@platform/jobs'

import { ensureCalendarStandardTables } from '../intelligence/macro-calendar/marketCalendarStandardTable'
import { syncOfficialStandardRows } from '../intelligence/macro-calendar/marketCalendarOfficialSourceRows'
import {
  landedReleaseScope, reconcileReleaseSeriesValues,
  type ReleaseValueReconcileReport
} from '../intelligence/macro-calendar/marketCalendarHistoricalValueFill'
import { scheduleLandedReleaseAnalysis } from '../intelligence/macro-calendar/marketCalendarReleaseAnalysisScheduling'

/**
 * **官方一场发布落地之后的一次性同步**（架构师 2026-11-25）：不在采集 handler 里做，也不挂启动。
 *
 * 三步是一条链，缺一步卡片就停在上一期：
 * 1. 官方修订 **→ 标准表**（这一期那几行拿到官方值；原来只有启动链会做，所以不重启永远看不到新一期）；
 * 2. 这一期里官方**不发布**的那几格（PCE 的月率）由 FRED 补上；
 * 3. 同一场发布会修订前几期（BEA 今晚一次改了 4–9 月），那几个码的已存值一并按序列对齐。
 *
 * 为什么是一次性定义而不是 `setSchedule`：它由「落地」这件事触发，没有周期；一次性运行不进
 * 调度表，读者关掉日历开关也不会留下一个定义。失败不重试（`maxAttempts: 1`）——下一场发布或
 * 下一次重启会再对齐一次，重试同一个失败只会白花一次额度。
 */
export const landedReleaseSyncJobPolicy = Object.freeze({
  handlerId: 'market-intelligence.syncLandedRelease',
  definitionId: 'market-intelligence.syncLandedRelease.once',
  title: 'Sync a just-landed official release into the standard table',
  timeoutMs: 90 * 1_000,
  retryPolicy: { maxAttempts: 1, backoff: 'none' as const, baseDelayMs: 0, maxDelayMs: 0 },
  /** 只有这条源的落地会走它：别的源落地不该动 PCE 那几格。 */
  providerId: 'macro-calendar-bea',
  /** 标准表里官方行的解析版本（与启动同步同一版）。 */
  parserVersion: 'official-standard-rows-v1'
})

export type LandedReleaseSyncReport = Readonly<{
  state: 'skipped' | 'synced'
  reason?: 'disabled' | 'no-landed-release'
  period?: string
  metricKeys?: readonly string[]
  synced?: number
  reconciled?: ReleaseValueReconcileReport
}>

export function createLandedReleaseSyncJob(deps: Readonly<{
  jobRuntime: Pick<JobRuntime, 'registerHandler' | 'enqueueDefinition'>
  database: () => DatabaseSync
  /**
   * 分析库（`market-analysis.sqlite`）的连接：发布分析的待跑表住那里，不在这条线自己的日历库里。
   * 与扫描方同一个句柄，否则两边各建一张空表、写进去的行永远扫不到。
   */
  analysisDatabase: () => DatabaseSync
  listEffectiveMonthAsOf: Parameters<typeof syncOfficialStandardRows>[1]['listEffectiveMonthAsOf']
  /** 一次发布里每个码只读一次序列（FRED，最近十几期）。 */
  readSeries: (metricKey: string) => Promise<ReadonlyMap<string, string>>
  /** 采集前的门：读者关掉了这条源就不花这次请求（`job-runtime` 的 handler 规矩）。 */
  readEnabled: () => Promise<boolean>
  now?: () => Date
  log?: (level: 'info' | 'warn' | 'error', event: string, fields?: Record<string, unknown>) => void
}>): Readonly<{
  /**
   * 发布作业 `updated` 之后调：**只入队**，不在采集 handler 里同步。
   * 入队失败只留一行日志——采集已经成功，下一条路（下一场发布、下一次重启）会再对齐。
   */
  enqueueNow: () => Promise<void>
  /** 只给用例/诊断用：跑一次，返回报告（handler 内部走的就是它）。 */
  runOnce: () => Promise<LandedReleaseSyncReport>
}> {
  const log = (level: 'info' | 'warn' | 'error', event: string, fields?: Record<string, unknown>): void => {
    deps.log?.(level, event, fields)
    if (level !== 'info') console.warn(`[macro-calendar] ${event}${fields === undefined ? '' : `：${JSON.stringify(fields)}`}`)
  }

  async function runOnce(): Promise<LandedReleaseSyncReport> {
    let enabled = false
    try { enabled = await deps.readEnabled() } catch { enabled = false }
    if (!enabled) return { state: 'skipped', reason: 'disabled' }
    const database = deps.database()
    const scope = landedReleaseScope(database, { providerId: landedReleaseSyncJobPolicy.providerId })
    if (scope === undefined) return { state: 'skipped', reason: 'no-landed-release' }
    const now = deps.now?.() ?? new Date()
    ensureCalendarStandardTables(database)
    // 第一步：官方修订 → 标准表（只写刚落地的那个月，不扫全表）。
    const synced = syncOfficialStandardRows(database, {
      listEffectiveMonthAsOf: deps.listEffectiveMonthAsOf,
      // 按**发布所在月**查：标准表的月视图落在发布日期上，10 月那期是 11 月发的。
      months: [scope.releaseMonth],
      asOf: now.toISOString(),
      parserVersion: landedReleaseSyncJobPolicy.parserVersion,
      onError: (message) => log('warn', 'macro-calendar.landed-release-sync.write-failed', { message })
    })
    // 第二步 + 第三步：这一期缺的那几格补上、前几期的修订对齐（每个码一次序列读出两半）。
    const reconciled = await reconcileReleaseSeriesValues(database, {
      metricKeys: scope.metricKeys,
      readSeries: deps.readSeries,
      nowMs: now.getTime(),
      // 这一期的官方值就是刚落地的那些：回刷只处理同一场发布修订的更早期次。
      landedPeriod: scope.period,
      onError: (message) => log('warn', 'macro-calendar.landed-release-sync.series-failed', { message })
    })
    // 第四步：**发布落地那一刻写待跑行**（写入口这一半；扫描与入队在另一线）。
    // 分析要等发布后 15 分钟才有定价，所以这一步只是落表；漏了它这场就等于「没触发」。
    let analysisDue: ReturnType<typeof scheduleLandedReleaseAnalysis> | undefined
    try {
      // 两个句柄各管一件事：发布读数从日历库读，待跑行写进分析库（扫描方读的就是后者）。
      analysisDue = scheduleLandedReleaseAnalysis(database, {
        analysisDatabase: deps.analysisDatabase(),
        today: now.toISOString().slice(0, 10)
      })
    } catch (error) {
      log('warn', 'macro-calendar.release-analysis-due-failed', { message: (error as Error)?.message ?? 'unknown' })
    }
    log('info', 'macro-calendar.landed-release-sync', {
      period: scope.period, metricKeys: scope.metricKeys.length,
      written: synced.written, failed: synced.failed,
      scanned: reconciled.scanned, filled: reconciled.filled,
      refreshed: reconciled.refreshed, unchanged: reconciled.unchanged,
      ...(analysisDue === undefined ? {} : {
        analysisScheduled: analysisDue.scheduled, analysisAlreadyScheduled: analysisDue.alreadyScheduled,
        analysisNotTriggered: analysisDue.notTriggered
      })
    })
    return {
      state: 'synced', period: scope.period, metricKeys: scope.metricKeys,
      synced: synced.written, reconciled
    }
  }

  deps.jobRuntime.registerHandler(landedReleaseSyncJobPolicy.handlerId, async () => {
    try { await runOnce() } catch (error) {
      // 这一步失败不许把已经成功的采集变成失败：留一行、等下一场发布或下一次重启。
      log('warn', 'macro-calendar.landed-release-sync.failed', { message: (error as Error)?.message ?? 'unknown' })
    }
  })

  return Object.freeze({
    async enqueueNow() {
      const definition: JobDefinition = {
        id: landedReleaseSyncJobPolicy.definitionId,
        owner: 'product',
        productId: 'market-intelligence',
        handlerId: landedReleaseSyncJobPolicy.handlerId,
        title: landedReleaseSyncJobPolicy.title,
        // 一次性运行：**没有 `audience`**——它不进调度表，读者既配置不了也停不了（契约这么规定的）。
        trigger: { kind: 'manual' },
        payload: {},
        concurrencyKey: landedReleaseSyncJobPolicy.handlerId,
        timeoutMs: landedReleaseSyncJobPolicy.timeoutMs,
        retryPolicy: landedReleaseSyncJobPolicy.retryPolicy
      }
      try {
        await deps.jobRuntime.enqueueDefinition(definition)
      } catch (error) {
        log('warn', 'macro-calendar.landed-release-sync.enqueue-failed', { message: (error as Error)?.message ?? 'unknown' })
      }
    },
    runOnce
  })
}
