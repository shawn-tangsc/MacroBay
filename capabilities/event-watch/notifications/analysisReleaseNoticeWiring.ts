import { BRIEFING_NOTIFICATION_EVENT_IDS } from '@capabilities/briefing/browser'
import type { NewsMagnitude } from '@capabilities/intelligence'
import type {
  NotificationSubmitOutcome,
  NotificationSubmitRequest
} from '@platform/notifications/contracts/notificationContracts'
import type {
  AnalysisConclusionNotice,
  AnalysisConclusionNotifierDeps,
  AnalysisConclusionPushOutcome
} from '@platform/ai/analysis-run/run/conclusionNotifier'
import { configuredAnalysisTriggerSourcePolicy } from '@platform/ai/analysis-run/run/analysisTriggerSourcePolicy'
import { analysisRunJobIds } from '@platform/ai/analysis-run/run/jobIds'
import { pushDiagnosticToAnalysisLog } from '@platform/ai/analysis-run/run/pushDiagnostics'
import {
  createManualFailureNotice,
  type ManualFailureNotifierBindings
} from '@platform/ai/analysis-run/run/manualFailureNotifier'
import type {
  AnalysisFailureNoticeBindings
} from '@platform/ai/analysis-run/run/failureNotice'
import {
  buildAnalysisFailureNoticeRequest,
  decideAttemptAbandoned,
  type AnalysisFailureNoticeDecision,
  type AnalysisFailureNoticesBindings
} from '@platform/ai/analysis-run/run/failureNotices'
import type { MarketAnalysisRepository } from '@platform/ai/analysis-run/store/marketAnalysisRepositoryAssembly'

import { CALENDAR_PRODUCT_ID } from '../application/eventWatchIdentity'

/**
 * 分析发布/失败通知的接线（2026-12-21 从产品 `jobs/analysisReleaseNoticeWiring.ts` 迁入 event-watch）。
 *
 * 这里只有「决策 → 一次提交」的接线；文案与事件声明归平台/各能力的通知目录：
 * - 平台分析事件 id（`platform.analysis.*`）是平台契约，本地闭集只写这三个；
 * - `analysisFailed` 事件归 briefing 的通知目录（`BRIEFING_NOTIFICATION_EVENT_IDS` 单一来源）；
 * - 产品动作键按产品 id 派生，事件 id、生产者 job id 与页面 id 仍由本模块按迁移期口径给出。
 */
const RUN_MARKET_ANALYSIS_JOB = analysisRunJobIds(CALENDAR_PRODUCT_ID).run

const actionKey = (actionId: string): string => `notification.action.${CALENDAR_PRODUCT_ID}.${actionId}`

const PLATFORM_ANALYSIS_EVENT_IDS = Object.freeze({
  manualFailed: 'platform.analysis.manual-failed',
  repeatedFailure: 'platform.analysis.repeated-failure',
  attemptAbandoned: 'platform.analysis.attempt-abandoned',
  recovered: 'platform.analysis.recovered'
})

/**
 * 结论推送 notifier 的工厂由装配处注入（实现与事件绑定归 briefing，event-watch 不 import 其根入口，
 * 避免 event-watch → briefing → … → event-watch 的循环初始化）。
 */
export type ConclusionNotifierFactory = (
  deps: Omit<AnalysisConclusionNotifierDeps, 'bindings'>
) => (notice: AnalysisConclusionNotice) => Promise<AnalysisConclusionPushOutcome>

export const analysisFailureNoticeBindings: AnalysisFailureNoticeBindings = Object.freeze({
  eventTypeId: BRIEFING_NOTIFICATION_EVENT_IDS.analysisFailed,
  producerId: RUN_MARKET_ANALYSIS_JOB,
  productId: CALENDAR_PRODUCT_ID,
  timelinePageId: 'intelligence',
  actionKeys: Object.freeze({
    retry: actionKey('retry-analysis'),
    timeline: actionKey('view-timeline'),
    checkModel: actionKey('check-model'),
    checkModelSettings: actionKey('check-model-settings')
  })
})

export const analysisFailureNoticesBindings: AnalysisFailureNoticesBindings = Object.freeze({
  eventIds: Object.freeze({
    repeatedFailure: PLATFORM_ANALYSIS_EVENT_IDS.repeatedFailure,
    attemptAbandoned: PLATFORM_ANALYSIS_EVENT_IDS.attemptAbandoned,
    recovered: PLATFORM_ANALYSIS_EVENT_IDS.recovered
  }),
  producerId: RUN_MARKET_ANALYSIS_JOB
})

export const manualFailureNotifierBindings: ManualFailureNotifierBindings = Object.freeze({
  eventTypeId: PLATFORM_ANALYSIS_EVENT_IDS.manualFailed,
  producerId: RUN_MARKET_ANALYSIS_JOB,
  productId: CALENDAR_PRODUCT_ID,
  actionKeys: Object.freeze({
    retry: actionKey('retry-analysis'),
    acknowledge: actionKey('acknowledge')
  })
})

/**
 * 「分析失败通知」这条链的另一半：**决策 → 一次提交**，以及"这次发布归到哪次运行"的覆盖查询。
 *
 * 两条纪律照旧：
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
    const eventTypeId = input.decision.kind === 'repeated-failure'
      ? PLATFORM_ANALYSIS_EVENT_IDS.repeatedFailure
      : input.decision.kind === 'attempt-abandoned'
        ? PLATFORM_ANALYSIS_EVENT_IDS.attemptAbandoned
        : PLATFORM_ANALYSIS_EVENT_IDS.recovered
    await input.submit({ ...request, eventTypeId })
  } catch {
    // 通知是记录的附加物：发不出去不改任何运行状态。
  }
}

/**
 * 一次发布被判"这篇不会再有了"时的那条通知。
 *
 * 能指的运行行是这次发布前几次尝试留下的那一行；**拿不到就不发**，也不伪造一个 id。
 */
export async function notifyAbandonedRelease(input: Readonly<{
  triggerKey: string
  groupId: string
  repository: Pick<MarketAnalysisRepository, 'listRuns'>
  occurredAt: string
  submit?: (request: NotificationSubmitRequest) => Promise<unknown>
}>): Promise<void> {
  const decision = decideAttemptAbandoned({
    line: configuredAnalysisTriggerSourcePolicy().analysisRunLineOf(input.triggerKey),
    runId: input.repository.listRuns().filter((run) => run.eventGroupId === input.groupId).at(-1)?.id ?? '',
    abandon: 'release'
  })
  await deliverAnalysisFailureNotice({
    decision,
    occurredAt: input.occurredAt,
    ...(input.submit === undefined ? {} : { submit: input.submit })
  })
}

/**
 * 运行时要的三个通知端口，一处构造。
 *
 * 0′ 与三档共用一次提交入口：文案没落时构造返回 undefined——不发半句话，也不因为一次通知
 * 没发出去就把已完成的运行弄成失败。
 */
export function createAnalysisNoticeDeps(input: Readonly<{
  submitNotification?: (request: NotificationSubmitRequest) => Promise<NotificationSubmitOutcome>
  /** N12 结论推送要用：读者时区的日界，以及"这一条是什么时候发生的"。 */
  now?: () => string
  timeZone?: () => string
  /** N12 结论推送的出站层工厂（由装配处注入 briefing 的实现）。 */
  createConclusionNotifier?: ConclusionNotifierFactory
  /** 判读推送的门槛读口（评分侧量级）：只转手，工厂这里不建库、不缓存。 */
  newsPushMagnitudeOf?: (input: Readonly<{ eventGroupId: string; itemId?: string }>) => NewsMagnitude | undefined
}>) {
  return {
    ...(input.newsPushMagnitudeOf === undefined ? {} : { newsPushMagnitudeOf: input.newsPushMagnitudeOf }),
    // 推送留痕落 app.log：没登记产品日志时这一条自己退回 stdout，事实不丢。
    logPushDiagnostic: pushDiagnosticToAnalysisLog,
    notifyManualFailure: createManualFailureNotice({
      submitNotification: input.submitNotification,
      bindings: manualFailureNotifierBindings
    }),
    notifyAnalysisNotice: async ({ decision, occurredAt }: Readonly<{
      decision: AnalysisFailureNoticeDecision; occurredAt: string
    }>) =>
      deliverAnalysisFailureNotice({
        decision, occurredAt,
        ...(input.submitNotification ? { submit: input.submitNotification } : {})
      }),
    // N12：只有信号唤起的那次会在成功写入后调它；没有提交入口时这一项不装——不发半句话。
    ...(input.submitNotification !== undefined && input.now !== undefined && input.timeZone !== undefined
      && input.createConclusionNotifier !== undefined
      ? {
          notifyAnalysisConclusion: input.createConclusionNotifier({
            submit: input.submitNotification,
            now: input.now,
            timeZone: input.timeZone,
            // 诊断出口接产品日志：notifier 的条目可能只有 firstSentenceLength，它没有 stage；
            // 统一补一个 stage: 'notifier' 再进产品日志，不丢那条事实。
            log: (entry) => pushDiagnosticToAnalysisLog({ ...entry, stage: entry.stage ?? 'notifier' })
          })
        }
      : {})
  }
}
