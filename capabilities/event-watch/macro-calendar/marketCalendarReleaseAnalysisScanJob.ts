import type { JobRuntime } from '@platform/jobs'

import type { ModuleSignalModuleId } from '@capabilities/briefing/browser'
import type { EventGroupType, SignalWithWindow } from '@capabilities/shared-contracts'
import type { SignalAnalysisService as PlatformSignalAnalysisService } from '@platform/ai/analysis-run'
import { CALENDAR_PRODUCT_ID } from '../application/eventWatchIdentity'
import { CALENDAR_RELEASE_ANALYSIS_JOB } from '../contracts/jobIds'
import { createCalendarReleaseAnalysisEnqueue } from './marketCalendarReleaseAnalysisEnqueue'
import { createMarketCalendarAnalysisDueTable } from './marketCalendarAnalysisDueTable'
import type { DatabaseSync } from 'node:sqlite'
import {
  decideDueAction, decideReviewAction, isMarketCalendarAnalysisBudgetSkipReason, marketCalendarAnalysisDuePolicy,
  type MarketCalendarAnalysisDueTable, type MarketCalendarAnalysisPhase, type MarketCalendarAnalysisTriggerBasis
} from './marketCalendarAnalysisDueTable'
import {
  calendarReleaseAnalysisDedupeKey, calendarReleaseAnalysisTriggerKeyByPhase
} from './calendarReleaseAnalysisIdentity'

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
type CalendarSignalAnalysisService = PlatformSignalAnalysisService<SignalWithWindow<ModuleSignalModuleId>, EventGroupType>

export const MARKET_CALENDAR_ANALYSIS_SCAN_INTERVAL_MS = 60_000

/** 入队结果：交出去了，或者明确没交（源关掉）。其余状态都按「已交出去」记账。 */
export type CalendarReleaseAnalysisEnqueueOutcome = 'queued' | 'disabled' | 'duplicate' | 'in-flight'

export type CalendarReleaseAnalysisEnqueue = (input: Readonly<{
  releaseKey: string
  phase: MarketCalendarAnalysisPhase
  dueAt: string
  /** 判定那一刻记下的门槛与读数：入队时原样带进账本的 values，不在这里重算。 */
  triggerBasis?: MarketCalendarAnalysisTriggerBasis
  /**
   * 上一次被额度拒掉的原因码：这一行在窗口内要「再交一次」，交给分析入口时只放行这一个原因。
   * 不给就是普通入队。
   */
  refusedReason?: string
}>) => Promise<CalendarReleaseAnalysisEnqueueOutcome>

export type CalendarReleaseAnalysisScanSummary = Readonly<{
  enqueued: number
  skipped: number
  waiting: number
}>

/**
 * **回问一次运行的结局**：按与入队同一个去重键查账本/运行行。
 *
 * 三态而不是两态：`pending` 与「查不到」同义（还在排队、或账本已经按保留期清掉），
 * 都不许当成 done——**没跑成**与**还没有答案**在这里不能合并。
 */
export type CalendarReleaseAnalysisRunOutcome =
  | 'succeeded'
  | 'failed'
  | 'pending'
  /**
   * **被额度拒绝**：账本里那一行是 `skipped` + 额度码，`analysis_run_id` 是空的。
   *
   * 这是终态，不是「还在排队」。从前这里只回 `pending`，于是待跑行一直 `queued`，一直等到两小时
   * 窗口过期才被记成 `window-expired`——页面那两小时显示的是「排队中」，原因也写错了。
   */
  | Readonly<{ state: 'refused'; reasonCode: string }>

export async function scanMarketCalendarReleaseAnalysis(deps: Readonly<{
  table: Pick<MarketCalendarAnalysisDueTable, 'listOpen' | 'read' | 'markQueued' | 'markDone' | 'markSkipped'>
  enqueue: CalendarReleaseAnalysisEnqueue
  now: () => string
  /** 源/开关关掉时不许跑；省略表示「没有开关可问」，照常跑。 */
  isSourceEnabled?: (releaseKey: string) => boolean | Promise<boolean>
  /**
   * 这一份运行成没成（按入队同一个去重键回问）。不给就按 `pending`：从前 `queued` 只是
   * 「等」，`markDone` 全仓没有调用点，跑成功的首份两小时后被记成 window-expired，复盘永远不入队。
   */
  readRunOutcome?: (input: Readonly<{
    releaseKey: string
    phase: MarketCalendarAnalysisPhase
    dueAt: string
    dedupeKey: string
    triggerKey: string
  }>) => CalendarReleaseAnalysisRunOutcome
  log?: (entry: Readonly<{ level: 'info' | 'warn'; message: string }>) => void | Promise<void>
}>): Promise<CalendarReleaseAnalysisScanSummary> {
  const now = deps.now()
  let enqueued = 0
  let skipped = 0
  let waiting = 0
  const outcomeOf = (row: Readonly<{ releaseKey: string, phase: MarketCalendarAnalysisPhase, dueAt: string }>) => {
    if (deps.readRunOutcome === undefined) return 'pending' as const
    const dedupeKey = calendarReleaseAnalysisDedupeKey({ phase: row.phase, dueAt: row.dueAt })
    // 键拼不出来说明到点时刻形状不对：不给答案，按 pending 等（不猜成成功/失败）。
    if (dedupeKey === undefined) return 'pending' as const
    try {
      return deps.readRunOutcome({ releaseKey: row.releaseKey, phase: row.phase, dueAt: row.dueAt,
        dedupeKey, triggerKey: calendarReleaseAnalysisTriggerKeyByPhase[row.phase] })
    } catch { return 'pending' as const }
  }

  for (const row of deps.table.listOpen()) {
    // 已经交出去的只等结果：一分钟一扫，绝不能把同一件事扫成两次调用。
    if (row.status === 'queued') {
      /**
       * **先问「成没成」**（Chief 2026-11-29）：从前这里只等，`markDone` 全仓没有调用点——
       * 跑成功的首份永远停在 queued，两小时后被记成 window-expired，复盘也永远等不到 done。
       * 判据是账本里同一去重键那次运行的终态；失败/作废一律不算 done，继续等窗口过期。
       */
      const outcome = outcomeOf(row)
      const queuedDueMs = Date.parse(row.dueAt)
      const pastWindow = !Number.isNaN(queuedDueMs) && Date.parse(now) >= queuedDueMs + marketCalendarAnalysisDuePolicy.windowMs
      if (typeof outcome === 'object' && outcome.state === 'refused' && isMarketCalendarAnalysisBudgetSkipReason(outcome.reasonCode)) {
        /**
         * 额度拒绝是**终态**，但只在窗口外：窗口内它是**临时**的（额度下一拍可能回来，观察模式
         * 期间必然回来），这一行要能再交一次，否则它会永远挂在 `queued`（2026-12-08 真库：那一场
         * 12-08 13:45 的贸易账，`alreadyScheduled` 每拍为真，跳过不了也跑不了）。
         *
         * 幂等靠两端：分析入口按账本行抢一次（同一 changeHash 只认一条），冻结作业单飞。
         * 所以反复扫只会反复算「要不要交」，不会产生第二次运行——真排上了，下一拍回问就是 pending。
         */
        if (!pastWindow) {
          const retried = await deps.enqueue({
            releaseKey: row.releaseKey, phase: row.phase, dueAt: row.dueAt,
            ...(row.triggerBasis === undefined ? {} : { triggerBasis: row.triggerBasis }),
            refusedReason: outcome.reasonCode
          })
          if (retried === 'disabled') {
            deps.table.markSkipped(row.releaseKey, row.phase, 'source-disabled')
            skipped += 1
            continue
          }
          enqueued += 1
          await deps.log?.({ level: 'info',
            message: `calendar release analysis re-queued after budget refusal: ${row.releaseKey}/${row.phase} (${outcome.reasonCode} → ${retried})` })
          continue
        }
        deps.table.markSkipped(row.releaseKey, row.phase, 'window-expired')
        skipped += 1
        await deps.log?.({ level: 'warn',
          message: `calendar release analysis refused by budget and the window is over: ${row.releaseKey}/${row.phase} (${outcome.reasonCode})` })
        continue
      }
      if (typeof outcome === 'object') {
        // 合并窗之类的「现在太近」：等下一拍，不记终态。
        waiting += 1
        continue
      }
      if (outcome === 'succeeded') {
        deps.table.markDone(row.releaseKey, row.phase)
        await deps.log?.({ level: 'info',
          message: `calendar release analysis finished: ${row.releaseKey}/${row.phase}` })
        continue
      }
      // 但「交出去之后进程被杀」要记账：过了窗口还停在 `queued`，就是那一次没跑成。
      // 不这么记，这一行会永远等下去，读者看到的是「一直准备中」，而不是「那份没跑」。
      if (pastWindow) {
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
    id: CALENDAR_RELEASE_ANALYSIS_JOB,
    owner: 'product' as const,
    productId: CALENDAR_PRODUCT_ID,
    handlerId: CALENDAR_RELEASE_ANALYSIS_JOB,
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
    table: Pick<MarketCalendarAnalysisDueTable, 'listOpen' | 'read' | 'markQueued' | 'markDone' | 'markSkipped'>
    enqueue: CalendarReleaseAnalysisEnqueue
    now: () => string
    isSourceEnabled?: (releaseKey: string) => boolean | Promise<boolean>
    /** 回问这次运行成没成（按入队同一个去重键）；不给就按 `pending`。 */
    readRunOutcome?: (input: Readonly<{
      releaseKey: string
      phase: MarketCalendarAnalysisPhase
      dueAt: string
      dedupeKey: string
      triggerKey: string
    }>) => CalendarReleaseAnalysisRunOutcome
  }>
): void {
  jobRuntime.registerHandler(CALENDAR_RELEASE_ANALYSIS_JOB, async (_payload, context) => {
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

/**
 * 装配用的薄入口：表、到点入队、「问跑成没成」一次接好（2026-12-11 抽离）。
 *
 * 抽出来的理由：装配文件贴着体积基线，只许变短。判据一条都不在这里——到点、过窗、复盘都在上面
 * 那个扫描作业里；这里只把三个依赖搬过去。
 */
export function registerCalendarReleaseAnalysisScanFromRuntime(input: Readonly<{
  jobRuntime: Pick<JobRuntime, 'registerHandler'>
  database: DatabaseSync
  requestAnalysis: CalendarSignalAnalysisService
  now: () => string
  readRunOutcome: NonNullable<Parameters<typeof registerCalendarReleaseAnalysisScanHandler>[1]['readRunOutcome']>
}>): void {
  registerCalendarReleaseAnalysisScanHandler(input.jobRuntime, {
    table: createMarketCalendarAnalysisDueTable(input.database),
    enqueue: createCalendarReleaseAnalysisEnqueue({ requestAnalysis: input.requestAnalysis }),
    now: input.now,
    readRunOutcome: input.readRunOutcome
  })
}
