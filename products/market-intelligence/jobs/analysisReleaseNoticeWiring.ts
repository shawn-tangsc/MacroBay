import type { NotificationSubmitRequest } from '@platform/notifications/contracts/notificationContracts'

import { createAnalysisConclusionNotifier } from '@capabilities/briefing'
import { pushDiagnosticToAnalysisLog } from '@platform/ai/analysis-run/run/pushDiagnostics'
import { createManualFailureNotice, type ManualFailureNotifierBindings } from '@platform/ai/analysis-run/run/manualFailureNotifier'

import type { AnalysisFailureNoticeDecision, AnalysisFailureNoticesBindings } from '@platform/ai/analysis-run/run/failureNotices'
import type { AnalysisFailureNoticeBindings } from '@platform/ai/analysis-run/run/failureNotice'
import {
  ACKNOWLEDGE_ACTION_KEY, ANALYSIS_CHECK_MODEL_ACTION_KEY, ANALYSIS_CHECK_MODEL_SETTINGS_ACTION_KEY,
  ANALYSIS_NOTIFICATION_EVENT_IDS, ANALYSIS_RETRY_ACTION_KEY, ANALYSIS_TIMELINE_ACTION_KEY,
  MARKET_INTELLIGENCE_NOTIFICATION_EVENT_IDS
} from '../catalogs/notificationEventKeys'
import { buildAnalysisFailureNoticeRequest, decideAttemptAbandoned } from '@platform/ai/analysis-run/run/failureNotices'
import { analysisRunLineOf } from '../analysis-runtime/analysisTriggerSourcePolicy'
import type { MarketAnalysisRepository } from '@platform/ai/analysis-run/store/marketAnalysisRepositoryAssembly'
import { analysisRunJobIds } from '@platform/ai/analysis-run/run/jobIds'
const { run: RUN_MARKET_ANALYSIS_JOB } = analysisRunJobIds('market-intelligence')

/** 分析失败通知的产品绑定：事件 id、产品动作键、产品/页面 id 与生产者 job id 留在产品侧注入。 */
export const analysisFailureNoticeBindings: AnalysisFailureNoticeBindings = Object.freeze({
  eventTypeId: MARKET_INTELLIGENCE_NOTIFICATION_EVENT_IDS.analysisFailed,
  producerId: RUN_MARKET_ANALYSIS_JOB,
  productId: 'market-intelligence',
  timelinePageId: 'intelligence',
  actionKeys: Object.freeze({
    retry: ANALYSIS_RETRY_ACTION_KEY,
    timeline: ANALYSIS_TIMELINE_ACTION_KEY,
    checkModel: ANALYSIS_CHECK_MODEL_ACTION_KEY,
    checkModelSettings: ANALYSIS_CHECK_MODEL_SETTINGS_ACTION_KEY
  })
})

export const analysisFailureNoticesBindings: AnalysisFailureNoticesBindings = Object.freeze({
  eventIds: Object.freeze({
    repeatedFailure: ANALYSIS_NOTIFICATION_EVENT_IDS.repeatedFailure,
    attemptAbandoned: ANALYSIS_NOTIFICATION_EVENT_IDS.attemptAbandoned,
    recovered: ANALYSIS_NOTIFICATION_EVENT_IDS.recovered
  }),
  producerId: RUN_MARKET_ANALYSIS_JOB
})

export const manualFailureNotifierBindings: ManualFailureNotifierBindings = Object.freeze({
  eventTypeId: ANALYSIS_NOTIFICATION_EVENT_IDS.manualFailed,
  producerId: RUN_MARKET_ANALYSIS_JOB,
  productId: 'market-intelligence',
  actionKeys: Object.freeze({
    retry: ANALYSIS_RETRY_ACTION_KEY,
    acknowledge: ACKNOWLEDGE_ACTION_KEY
  })
})

/**
 * 「分析失败通知」这条链的另一半：**决策 → 一次提交**，以及"这次发布归到哪次运行"的覆盖查询。
 *
 * 从 `registerMarketAnalysisRuntime` 里整块搬出来的，逻辑一行未改：装配文件只留"什么时候问"，
 * 这里回答"问什么、拿到决策怎么发"。两条纪律照旧：
 * - **平台文案没落时不发**（半句话比没有更糟）；
 * - **提交失败不许影响已完成的运行**（记录是事实，通知是附加物）。
 */
export async function deliverAnalysisFailureNotice(input: Readonly<{
  decision: AnalysisFailureNoticeDecision
  occurredAt: string
  submit?: (request: NotificationSubmitRequest) => Promise<unknown>
}>): Promise<void> {
  try {
    const request = buildAnalysisFailureNoticeRequest(input.decision, input.occurredAt, analysisFailureNoticesBindings)
    if (request === undefined || input.submit === undefined) return
    // 事件 id 必须在提交点上显式出现：门禁只认字面量、常量表成员、简写属性与封闭表查表。
    // ① id 那一行要与赋值写在同一行（多行三元门禁解析不到）；② 值与 request 里的一致，只改写法。
    const eventTypeId = input.decision.kind === 'repeated-failure' ? ANALYSIS_NOTIFICATION_EVENT_IDS.repeatedFailure : input.decision.kind === 'attempt-abandoned' ? ANALYSIS_NOTIFICATION_EVENT_IDS.attemptAbandoned : ANALYSIS_NOTIFICATION_EVENT_IDS.recovered
    await input.submit({ ...request, eventTypeId, })
  } catch {
    // 通知是记录的附加物：发不出去不改任何运行状态。
  }
}

/**
 * 一次发布被判"这篇不会再有了"时的那条通知。
 *
 * 搬出来的是**整块判断**（用哪条运行行、拿不到就不发），不是一句提交：以前这段在装配文件里，
 * 二十行的接线里夹着一条业务规则，改通知就得到处翻。
 */
export async function notifyAbandonedRelease(input: Readonly<{
  triggerKey: string
  groupId: string
  repository: Pick<MarketAnalysisRepository, 'listRuns'>
  occurredAt: string
  submit?: (request: NotificationSubmitRequest) => Promise<unknown>
}>): Promise<void> {
  // 这篇不会再有了。能指的运行行是这次发布前几次尝试留下的那一行；**拿不到就不发**，也不伪造
  // 一个 id——伪造出来的链接点开只能是「没找到」，那比不发更糟。
  const decision = decideAttemptAbandoned({
    line: analysisRunLineOf(input.triggerKey),
    runId: input.repository.listRuns().filter((run) => run.eventGroupId === input.groupId).at(-1)?.id ?? '',
    abandon: 'release'
  })
  await deliverAnalysisFailureNotice({ decision, occurredAt: input.occurredAt, ...(input.submit === undefined ? {} : { submit: input.submit }) })
}

/**
 * 运行时要的三个通知端口，一处构造。
 *
 * 0′ 与三档共用一次提交入口：文案没落时构造返回 undefined——不发半句话，也不因为一次通知
 * 没发出去就把已完成的运行弄成失败。
 */
export function createAnalysisNoticeDeps(input: Readonly<{
  submitNotification?: (request: NotificationSubmitRequest) => Promise<unknown>
  /** N12 结论推送要用：读者时区的日界，以及"这一条是什么时候发生的"。 */
  now?: () => string
  timeZone?: () => string
  /**
   * 判读推送的门槛读口（评分侧量级，用户 2026-12-13）：只转手，工厂这里不建库、不缓存。
   * 装配根注入 `readNewsMagnitudeOf(store, …)` 包出来的那一个。
   */
  newsPushMagnitudeOf?: import('../analysis-runtime/analysisLines').AnalysisLinePersistDeps['newsPushMagnitudeOf']
}>) {
  return {
    ...(input.newsPushMagnitudeOf === undefined ? {} : { newsPushMagnitudeOf: input.newsPushMagnitudeOf }),
    // 推送留痕落 app.log（2026-12-08）：没登记产品日志时这一条自己退回 stdout，事实不丢。
    logPushDiagnostic: pushDiagnosticToAnalysisLog,
    notifyManualFailure: createManualFailureNotice({ submitNotification: input.submitNotification, bindings: manualFailureNotifierBindings }),
    notifyAnalysisNotice: async ({ decision, occurredAt }: Readonly<{ decision: AnalysisFailureNoticeDecision; occurredAt: string }>) =>
      deliverAnalysisFailureNotice({ decision, occurredAt, ...(input.submitNotification ? { submit: input.submitNotification } : {}) }),
    // N12：只有信号唤起的那次会在成功写入后调它；没有提交入口时这一项不装——不发半句话。
    ...(input.submitNotification !== undefined && input.now !== undefined && input.timeZone !== undefined
      ? {
          notifyAnalysisConclusion: createAnalysisConclusionNotifier({
            submit: input.submitNotification as Parameters<typeof createAnalysisConclusionNotifier>[0]['submit'],
            now: input.now,
            timeZone: input.timeZone,
            // 诊断出口接产品日志（2026-12-09）：不接的话 notifier 的跳过与失败只落到 stdout，
            // app.log 里按 runId 一条都查不到——「没推也没留为什么」就是这么来的。
            // notifier 的条目可能只有 `firstSentenceLength`（首句过长），它没有 stage：
            // 统一补一个 `stage: 'notifier'` 再进产品日志，不丢那条事实。
            log: (entry) => pushDiagnosticToAnalysisLog({ ...entry, stage: entry.stage ?? 'notifier' })
          })
        }
      : {}),  }
}
