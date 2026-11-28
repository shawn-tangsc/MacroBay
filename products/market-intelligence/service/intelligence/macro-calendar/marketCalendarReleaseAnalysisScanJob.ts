import type { JobRuntime } from '@platform/jobs'

import { INTELLIGENCE_CALENDAR_RELEASE_ANALYSIS_JOB } from '../jobs/intelligenceJobIds'
import {
  decideDueAction, decideReviewAction, marketCalendarAnalysisDuePolicy,
  type MarketCalendarAnalysisDueTable, type MarketCalendarAnalysisPhase, type MarketCalendarAnalysisTriggerBasis
} from './marketCalendarAnalysisDueTable'

/**
 * 日历发布分析的**扫描方**（口径 §3.6；写入口在日历线那侧，见 `marketCalendarReleaseAnalysisScheduling`）。
 *
 * 为什么必须是一分钟一拍、且单独一个作业：开跑时刻是「发布 + 15 分钟」，晚 15 分钟这份分析就废了。
 * 并入 15 分钟的盘口 tick 会让它落在 +15～+30 分钟之间，等于把「即时反应」拖成「事后回顾」；
 * 所以这里只查那张小表（几十行量级），空表一拍就返回。
 *
 * 三条规矩：
 * 1. **表是唯一事实**：到点没到、过窗没过都由 `decideDueAction` / `decideReviewAction` 判，
 *    这里不另算时间。复盘还要等首份跑过——没有「跟谁比」就没有复盘。
 * 2. **每件事只交出去一次**：交出去（`markQueued`）之后一分钟再扫到它，只算「等结果」，
 *    绝不重复入队——那会把一次发布花成两次模型调用。
 * 3. **过窗不静默**：超过 2 小时一律记 `skipped` + `window-expired`，读者看到的是「那份没跑」，
 *    不是「没有那份」。源关掉记 `source-disabled`，同样写进表，不靠日志。
 */

/** 一分钟一拍：这是「+15 分钟」的精度来源，不是可调参数。 */
export const MARKET_CALENDAR_ANALYSIS_SCAN_INTERVAL_MS = 60_000

/** 入队结果：交出去了，或者明确没交（源关掉）。其余状态都按「已交出去」记账。 */
export type CalendarReleaseAnalysisEnqueueOutcome = 'queued' | 'disabled' | 'duplicate' | 'in-flight'

export type CalendarReleaseAnalysisEnqueue = (input: Readonly<{
  releaseKey: string
  phase: MarketCalendarAnalysisPhase
  dueAt: string
  /** 判定那一刻记下的门槛与读数：入队时原样带进账本的 values，不在这里重算。 */
  triggerBasis?: MarketCalendarAnalysisTriggerBasis
}>) => Promise<CalendarReleaseAnalysisEnqueueOutcome>

export type CalendarReleaseAnalysisScanSummary = Readonly<{
  enqueued: number
  skipped: number
  waiting: number
}>

export async function scanMarketCalendarReleaseAnalysis(deps: Readonly<{
  table: Pick<MarketCalendarAnalysisDueTable, 'listOpen' | 'read' | 'markQueued' | 'markSkipped'>
  enqueue: CalendarReleaseAnalysisEnqueue
  now: () => string
  /** 源/开关关掉时不许跑；省略表示「没有开关可问」，照常跑。 */
  isSourceEnabled?: (releaseKey: string) => boolean | Promise<boolean>
  log?: (entry: Readonly<{ level: 'info' | 'warn'; message: string }>) => void | Promise<void>
}>): Promise<CalendarReleaseAnalysisScanSummary> {
  const now = deps.now()
  let enqueued = 0
  let skipped = 0
  let waiting = 0

  for (const row of deps.table.listOpen()) {
    // 已经交出去的只等结果：一分钟一扫，绝不能把同一件事扫成两次调用。
    if (row.status === 'queued') {
      // 但「交出去之后进程被杀」要记账：过了窗口还停在 `queued`，就是那一次没跑成。
      // 不这么记，这一行会永远等下去，读者看到的是「一直准备中」，而不是「那份没跑」。
      const queuedDueMs = Date.parse(row.dueAt)
      if (!Number.isNaN(queuedDueMs) && Date.parse(now) >= queuedDueMs + marketCalendarAnalysisDuePolicy.windowMs) {
        deps.table.markSkipped(row.releaseKey, row.phase, 'window-expired')
        skipped += 1
        await deps.log?.({
          level: 'warn',
          message: `calendar release analysis never finished: ${row.releaseKey}/${row.phase} (window-expired after queued)`
        })
        continue
      }
      waiting += 1
      continue
    }
    const sourceEnabled = deps.isSourceEnabled === undefined ? undefined : await deps.isSourceEnabled(row.releaseKey)
    const decision = row.phase === 'review'
      ? decideReviewAction({
        reviewStatus: row.status,
        reviewDueAt: row.dueAt,
        // 首份的行读不到就是「还没写」——复盘等它，不拿别的阶段顶。
        initialStatus: deps.table.read(row.releaseKey, 'initial')?.status ?? 'pending',
        now,
        ...(sourceEnabled === undefined ? {} : { sourceEnabled })
      })
      : decideDueAction({
        status: row.status,
        dueAt: row.dueAt,
        now,
        ...(sourceEnabled === undefined ? {} : { sourceEnabled })
      })

    if (decision.action === 'wait') {
      waiting += 1
      continue
    }
    if (decision.action === 'skip') {
      deps.table.markSkipped(row.releaseKey, row.phase, decision.reason)
      skipped += 1
      await deps.log?.({
        level: 'warn',
        message: `calendar release analysis skipped: ${row.releaseKey}/${row.phase} (${decision.reason})`
      })
      continue
    }

    // 入队失败直接往上抛：这一行还是 `pending`，下一分钟重试；吞掉就是「没跑也没记」。
    const outcome = await deps.enqueue({
      releaseKey: row.releaseKey, phase: row.phase, dueAt: row.dueAt,
      ...(row.triggerBasis === undefined ? {} : { triggerBasis: row.triggerBasis })
    })
    if (outcome === 'disabled') {
      deps.table.markSkipped(row.releaseKey, row.phase, 'source-disabled')
      skipped += 1
      continue
    }
    // `duplicate` / `in-flight` 也算交出去了：库里已经有这一场这一次的记录，再交一次就是重复花钱。
    deps.table.markQueued(row.releaseKey, row.phase)
    enqueued += 1
    await deps.log?.({
      level: 'info',
      message: `calendar release analysis queued: ${row.releaseKey}/${row.phase} (${outcome})`
    })
  }

  return { enqueued, skipped, waiting }
}

export function calendarReleaseAnalysisScanDefinition() {
  return {
    // 定义 id 与 handlerId 一致（与另外四个分析作业同一个约定）：排期与运行记录按同一个名字聚合。
    id: INTELLIGENCE_CALENDAR_RELEASE_ANALYSIS_JOB,
    owner: 'product' as const,
    productId: 'market-intelligence',
    handlerId: INTELLIGENCE_CALENDAR_RELEASE_ANALYSIS_JOB,
    // 作业名必须双语：运行日志与定时任务页直接显示它。
    title: { 'zh-CN': '日历发布分析到点开跑', 'en-US': 'Run calendar release analysis when due' },
    audience: 'internal' as const,
    trigger: { kind: 'interval' as const, intervalMs: MARKET_CALENDAR_ANALYSIS_SCAN_INTERVAL_MS, anchor: 'lastComplete' as const },
    payload: {}
  }
}

/**
 * 只注册 handler，**不排期**：分析能力默认关闭，排期由 `applySchedules(enabled)` 统一开关。
 * 在这里自己 `setSchedule` 会让「关闭」状态下仍有一个时钟在走——那正是这条能力反复强调不许出现的形状。
 */
export function registerCalendarReleaseAnalysisScanHandler(
  jobRuntime: Pick<JobRuntime, 'registerHandler'>,
  deps: Readonly<{
    table: Pick<MarketCalendarAnalysisDueTable, 'listOpen' | 'read' | 'markQueued' | 'markSkipped'>
    enqueue: CalendarReleaseAnalysisEnqueue
    now: () => string
    isSourceEnabled?: (releaseKey: string) => boolean | Promise<boolean>
  }>
): void {
  jobRuntime.registerHandler(INTELLIGENCE_CALENDAR_RELEASE_ANALYSIS_JOB, async (_payload, context) => {
    const summary = await scanMarketCalendarReleaseAnalysis({
      ...deps,
      log: async (entry) => { await context.log(entry) }
    })
    // 表空（三个计数都是 0）不写日志：一分钟一条「什么都没发生」是噪音，不是记录。
    if (summary.enqueued === 0 && summary.skipped === 0) return
    await context.log({
      level: summary.skipped > 0 ? 'warn' : 'info',
      message: `Calendar release analysis scan: ${summary.enqueued} queued, ${summary.skipped} skipped, ${summary.waiting} waiting.`
    })
  })
}
