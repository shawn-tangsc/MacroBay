import type { NotificationSubmitRequest } from '@platform/notifications/contracts/notificationContracts'

import {
  createAnalysisConclusionNotifier,
  type AnalysisConclusionNotice,
  type AnalysisConclusionPushOutcome
} from '../analysis/analysisConclusionNotifier'
import { pushDiagnosticToAnalysisLog } from '../analysis/analysisPushDiagnostics'
import { createManualFailureNotice } from '../analysis/analysisManualFailureNotifier'

import type { AnalysisFailureNoticeDecision } from '../analysis/analysisFailureNotices'
import { ANALYSIS_NOTIFICATION_EVENT_IDS } from '../../../contracts/notificationEventKeys'
import { buildAnalysisFailureNoticeRequest, decideAttemptAbandoned } from '../analysis/analysisFailureNotices'
import { analysisRunLineOf } from '../analysis/analysisTriggerSourcePolicy'
import type { MarketAnalysisRepository } from '../store/marketAnalysisRepository'
import { noteNewsAnalysisFinished } from '@platform/desktop/main/bypassEmbed/bypassEmbedNewsFreshPartWiring'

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
    const request = buildAnalysisFailureNoticeRequest(input.decision, input.occurredAt)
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
export type AnalysisNoticeDeps = Readonly<{
  logPushDiagnostic: typeof pushDiagnosticToAnalysisLog
  notifyManualFailure: ReturnType<typeof createManualFailureNotice>
  notifyAnalysisNotice: (input: Readonly<{ decision: AnalysisFailureNoticeDecision; occurredAt: string }>) => Promise<void>
  notifyAnalysisConclusion?: (notice: AnalysisConclusionNotice) => Promise<AnalysisConclusionPushOutcome | void>
}>

export function createAnalysisNoticeDeps(input: Readonly<{
  submitNotification?: (request: NotificationSubmitRequest) => Promise<unknown>
  /** N12 结论推送要用：读者时区的日界，以及"这一条是什么时候发生的"。 */
  now?: () => string
  timeZone?: () => string
}>): AnalysisNoticeDeps {
  const base = {
    // 推送留痕落 app.log（2026-12-08）：没登记产品日志时这一条自己退回 stdout，事实不丢。
    logPushDiagnostic: pushDiagnosticToAnalysisLog,
    notifyManualFailure: createManualFailureNotice({ submitNotification: input.submitNotification }),
    notifyAnalysisNotice: async ({ decision, occurredAt }: Readonly<{ decision: AnalysisFailureNoticeDecision; occurredAt: string }>) =>
      deliverAnalysisFailureNotice({ decision, occurredAt, ...(input.submitNotification ? { submit: input.submitNotification } : {}) })
  }
  if (input.submitNotification === undefined || input.now === undefined || input.timeZone === undefined) return base
  const notifier = createAnalysisConclusionNotifier({
    submit: input.submitNotification as Parameters<typeof createAnalysisConclusionNotifier>[0]['submit'],
    now: input.now,
    timeZone: input.timeZone,
    // 诊断出口接产品日志（2026-12-09）：不接的话 notifier 的跳过与失败只落到 stdout，
    // app.log 里按 runId 一条都查不到——「没推也没留为什么」就是这么来的。
    // notifier 的条目可能只有 `firstSentenceLength`（首句过长），它没有 stage：
    // 统一补一个 `stage: 'notifier'` 再进产品日志，不丢那条事实。
    log: (entry) => pushDiagnosticToAnalysisLog({ ...entry, stage: entry.stage ?? 'notifier' })
  })
  return {
    ...base,
    /**
     * 新闻分析（自动与手动都带 `moduleId: 'news-sentiment'`）到这一句就算这一单收尾：
     * 正文已写库、推送这一跳也结束了。**在 notifier 结算之后**才排换 part——running 期间不做任何事。
     * 换 part 本身在平台侧的实验里，失败只记日志，绝不改变这次投递的结果。
     */
    notifyAnalysisConclusion: async (notice: AnalysisConclusionNotice) => {
      try {
        return await notifier(notice)
      } finally {
        if (isNewsConclusion(notice)) noteNewsAnalysisFinished()
      }
    }
  }
}

/** 新闻线的两种触发键 + 模块身份；市场线/日历线不换申猴的 part。 */
function isNewsConclusion(notice: Readonly<{ triggerKey: string; moduleId?: string | null }>): boolean {
  return notice.moduleId === 'news-sentiment'
    || notice.triggerKey.startsWith('news.')
    || notice.triggerKey.startsWith('signal.news-sentiment')
}
