import type { DatabaseSync } from 'node:sqlite'

import type { JobRuntime } from '@platform/jobs'
import { waitForRendererFirstFrame } from '@platform/desktop/window/rendererFirstFrame'

import type { CalendarStandardWriteLayer } from '../intelligence/macro-calendar/calendarStandardWriteLayer'

import {
  createZeroXRouterCalendarScheduler,
  type ZeroXRouterCalendarAutomaticRefresh
} from '../intelligence/macro-calendar/0xrouter-calendar/zeroXRouterCalendarScheduler'
import {
  readObservationWatermark, type StandardBackfillProviderId
} from '../intelligence/macro-calendar/marketCalendarStandardBackfill'
import {
  backfillStandardRowsFromObservationsInBatches, standardBackfillBatchPolicy
} from '../intelligence/macro-calendar/marketCalendarStandardBackfillBatches'
import { scheduleLandedReleaseAnalysis } from '../intelligence/macro-calendar/marketCalendarReleaseAnalysisScheduling'

/**
 * 0xrouter 三路日历的**调度接线**（2026-11-16）。
 *
 * 为什么需要这一笔：调度器早就写好了（每条 feed 一个作业定义、启用才注册、禁用 removeSchedule），
 * 但**全仓没有任何生产调用点**——所以「设置里打开了」不等于「有作业在跑」。真库的现场是：
 * 三路 profile 都是 enabled=true，观测表的 `last_seen_at` 却停在 2026-11-12，作业运行记录同一天断。
 *
 * 第二件事：采集只写观测表，**标准表那一段是按批转换出来的**。转换不接回采集链，作业跑起来
 * 界面也还是空的。所以 `onRefreshCompleted` 里调 `backfillStandardRowsFromObservations`
 * （幂等、按发布去重、算不出身份的落 `unmapped`）——不另写一份「怎么把观测变成行」。
 */
export type ZeroXRouterCalendarScheduleLog =
  (level: 'info' | 'warn' | 'error', event: string, fields?: Record<string, unknown>) => void

export type ZeroXRouterCalendarSchedule = Readonly<{
  initialize: () => Promise<void>
  /** 读者改了开关之后对账用（启用 → 注册；禁用 → removeSchedule）。 */
  syncSchedule: () => Promise<void>
  dispose: () => void
}>

export function wireZeroXRouterCalendarSchedule(input: Readonly<{
  jobRuntime: Pick<JobRuntime, 'registerHandler' | 'setSchedule' | 'removeSchedule' | 'enqueueDefinition'>
  database: DatabaseSync
  /**
   * 分析库的连接（`market-analysis.sqlite`）：发布分析的待跑表住那里。
   *
   * 与扫描方必须是同一个句柄——日历库与分析库不是同一个文件，拿错一个会各建一张空表，
   * 写进去的行扫描方永远读不到，而且谁都不报错。
   */
  analysisDatabase: DatabaseSync
  /** 三路的批量采集入口（`marketCalendar.refreshAutomatic`）。 */
  refreshAutomatic: ZeroXRouterCalendarAutomaticRefresh['refreshAutomatic']
  /** 0xrouter 的就绪判定（开关 + 凭据），与采集链共用同一个读数口。 */
  readReadiness: () => Promise<{ enabled: boolean; hasCredential: boolean }>
  /** 当前启用的 feed（sourceId 列表）；没建过档案按开处理，与日历域既有口径一致。 */
  readEnabledFeeds: () => readonly string[] | Promise<readonly string[]>
  log?: ZeroXRouterCalendarScheduleLog
  /** 装配即对账（生产如此）；用例关掉它，自己决定何时 initialize。 */
  startImmediately?: boolean
  /** 观测表里这条腿的 provider id；生产是 0xrouter 采集写的那一个。 */
  observationProviderId?: StandardBackfillProviderId
  /** 写入层：成功/失败都记一笔（用户 2026-11-19）。 */
  writeLayer?: Pick<CalendarStandardWriteLayer, 'recordAttempt'>
  /** 时钟；只用来推「今天」（待跑表按发布日收窄范围）。用例注入，生产不传。 */
  now?: () => Date
  /**
   * 渲染层首帧（可等待）。首次自动刷新挂在它后面，不和首帧抢主线程（2026-12-02 启动慢）。
   *
   * 不传时行为与改动前逐字相同；生产由 `composition/platformCore` 注入。
   */
  waitForFirstFrame?: () => Promise<unknown>
}>): ZeroXRouterCalendarSchedule {
  /** 上一次**成功**转完时观测表的水位线（进程内；重启后的第一次全量跑一次，用来补停机期间的变化）。 */
  let lastBackfillWatermark: string | undefined
  /** 一轮分批回填还没跑完时，新的采集回调只记一行、不并进来（两轮同时写同一批行没有意义）。 */
  let backfillRunning = false
  const scheduler = createZeroXRouterCalendarScheduler({
    jobRuntime: input.jobRuntime,
    readReadiness: input.readReadiness,
    readEnabledFeeds: input.readEnabledFeeds,
    refreshAutomatic: (feeds) => input.refreshAutomatic(feeds),
    // 生产默认等渲染层首帧（20 秒上界）：采集不许和首帧抢主线程。用例可注入假的。
    waitForFirstFrame: input.waitForFirstFrame ?? (() => waitForRendererFirstFrame({ timeoutMs: 20_000 })),
    onRefreshCompleted: async (items) => {
      // 全都不成功就不转：没写进观测表的一批，转了也只会把旧行原样再写一遍。
      if (!items.some((item) => item.state === 'succeeded')) return
      // 调度器会 await 这个回调（`onRefreshCompleted` 允许 Promise）：分批回填写完之后这一环才算完，
      // 失败由 `runStandardBackfill` 自己兜住（采集这一轮已成功，不因回填失败把它判成失败）。
      await runStandardBackfill()
    }
  })
  /**
   * **一轮标准行回填**（2026-12-18 改成分批 + 单飞）：原来这里是一整轮同步写完，真库副本实测
   * 11.3 秒、主循环同长度停顿（界面卡住）。现在写按批让出；水位线判据、失败不推进水位线的语义不变。
   */
  async function runStandardBackfill(): Promise<void> {
    const providerId = input.observationProviderId ?? '0xrouter'
    if (backfillRunning) {
      input.log?.('info', 'macro-calendar.zero-xrouter-standard-rows-skipped',
        { providerId, reason: 'backfill-in-flight' })
      return
    }
    /**
     * **水位线**（Chief 2026-11-29）：采集每 5 秒回调一次，而回填是从观测表重新规划整表。
     * 判据是这家源在观测表里的 `max(last_seen_at)`：与上次成功转完时相同 → 没有新观测，
     * 整轮跳过（**不是**「没有数据」）。第一次（进程内没有水位线）照旧全量跑一次；
     * 失败不推进水位线，下一轮会重试同一批。
     */
    const watermark = readObservationWatermark(input.database, providerId)
    if (watermark !== undefined && watermark === lastBackfillWatermark) {
      input.log?.('info', 'macro-calendar.zero-xrouter-standard-rows-skipped',
        { providerId, watermark, reason: 'no-new-observations' })
      scheduleReleaseAnalysisDues()
      return
    }
    backfillRunning = true
    const startedAt = Date.now()
    try {
      const report = await backfillStandardRowsFromObservationsInBatches(input.database,
        { providerId,
          ...(lastBackfillWatermark === undefined ? {} : { sinceLastSeenAt: lastBackfillWatermark }),
          ...(input.writeLayer === undefined ? {} : { writeLayer: input.writeLayer }),
          onChunk: (chunk) => {
            // 单批过长（阈值 1 秒）记一行 warn：下一轮该把批调小，而不是等下一次卡顿才发现。
            if (chunk.durationMs > 1_000) {
              input.log?.('warn', 'macro-calendar.standard-backfill-slow-chunk',
                { providerId, index: chunk.index, rows: chunk.rows, durationMs: chunk.durationMs })
            }
          },
          log: (level, event, fields) => { input.log?.(level, event, fields) } })
      if (watermark !== undefined) lastBackfillWatermark = watermark
      scheduleReleaseAnalysisDues()
      input.log?.('info', 'macro-calendar.zero-xrouter-standard-rows', {
        releases: report.releases, written: report.written,
        skippedExisting: report.skippedExisting, unmappedMissingCountry: report.unmappedMissingCountry,
        // 主线程判据：整轮耗时与最长一批（分批前这两个数不存在，慢也只能从 lag 里看出来）。
        durationMs: Date.now() - startedAt, chunks: report.chunks,
        maxChunkMs: report.maxChunkMs, rowsPerBatch: standardBackfillBatchPolicy.rowsPerBatch,
        // 同一概念只留一个码：未季调那支不再进标准表，停靠到「未入标准表」（计数必须看得见）。
        supersededSameConcept: report.supersededSameConcept,
        // 源自报期次与兜底规则不一致的次数：不丢行，但必须看得见（否则标错的源头没人发现）。
        periodRuleConflicts: report.periodRuleConflicts,
        ...(report.periodRuleConflictIdentities.length === 0 ? {}
          : { periodRuleConflictIdentities: report.periodRuleConflictIdentities })
      })
    } catch (error) {
      // 中途失败：已写的批留下（每批独立事务、upsert 幂等），水位线不推进 → 下一轮重跑同一批。
      input.log?.('warn', 'macro-calendar.zero-xrouter-standard-rows-failed', {
        providerId, durationMs: Date.now() - startedAt,
        message: error instanceof Error ? error.message : String(error)
      })
    } finally {
      backfillRunning = false
    }
  }

  /**
   * 发布落地之后把「这个发布日刚落地的那几场发布」写进待跑表（写入口这一半；扫描在另一线）。
   *
   * 只能挂在这里：分析要在发布后 15 分钟才开跑，所以发布那一刻要做的事只是**落下待跑行**。
   * 失败不拖累日历 tick：转标准行已经成功了，这一行漏掉等于「这场没触发」，所以留日志、不抛。
   */
  function scheduleReleaseAnalysisDues(): void {
    try {
      // 两个句柄各管一件事：发布读数从日历库读，待跑行写进分析库（扫描方读的就是后者）。
      const report = scheduleLandedReleaseAnalysis(input.database, {
        analysisDatabase: input.analysisDatabase,
        today: (input.now?.() ?? new Date()).toISOString().slice(0, 10)
      })
      if (report.scanned > 0) input.log?.('info', 'macro-calendar.release-analysis-due', { ...report })
    } catch (error) {
      input.log?.('warn', 'macro-calendar.release-analysis-due-failed', {
        message: error instanceof Error ? error.message : String(error)
      })
    }
  }

  const schedule: ZeroXRouterCalendarSchedule = Object.freeze({
    async initialize(): Promise<void> {
      try {
        await scheduler.initialize()
      } catch (error) {
        // 装配失败不阻断启动：这条链占的是「日历自动刷新」，把它拖垮会连累整个产品起来。
        input.log?.('warn', 'macro-calendar.zero-xrouter-schedule-failed', {
          message: error instanceof Error ? error.message : String(error)
        })
      }
    },
    async syncSchedule(): Promise<void> {
      try {
        await scheduler.syncSchedule()
      } catch (error) {
        input.log?.('warn', 'macro-calendar.zero-xrouter-sync-failed', {
          message: error instanceof Error ? error.message : String(error)
        })
      }
    },
    dispose: () => scheduler.dispose()
  })
  if (input.startImmediately !== false) void schedule.initialize()
  return schedule
}