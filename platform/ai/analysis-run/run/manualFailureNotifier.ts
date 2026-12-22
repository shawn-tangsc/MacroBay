import type { NotificationSubmitRequest } from '@platform/notifications/contracts/notificationContracts'
import { PLATFORM_ANALYSIS_NOTIFICATION_EVENT_IDS } from '@platform/notifications/contracts/platformNotificationEvents'
import { renderPlatformEventCopy } from '@platform/notifications/producers/platformEventCopy'

import type { AnalysisKind } from '../contracts/analysisKinds'

/** 产品通知绑定（事件 id、产品动作键、产品 id、生产者 job id）：由产品装配注入，平台不写死。 */
export type ManualFailureNotifierBindings = Readonly<{
  eventTypeId: string
  producerId: string
  productId: string
  actionKeys: Readonly<{ retry: string; acknowledge: string }>
}>

/**
 * 0′：a failure the reader asked for is always answered.
 *
 * The reader pressed "Analyze now" and is watching the panel. The run spends two to four minutes,
 * then nothing appears — that is the one silence a reader cannot act on, because he is standing
 * right there waiting. Every other failure level is throttled; this one is not.
 *
 * The event id, its surfaces and its dedupe key are a cross-module contract: the approval row is
 * signed in the platform notification table, and until it is, this producer cannot deliver. The
 * id below is the agreed one; nothing here changes the platform side by itself.
 *
 * Two rules the wording follows: the body carries a human sentence, never a raw provider error
 * (those can contain URLs and key fragments), and the code stays behind the deep link into the run
 * log rather than in the sentence.
 */
/**
 * The failure itself. It carries **no reader language**: both sentences are composed at submit
 * time, so a reader who switches language later still reads the sentence in the new language.
 * (The old shape took the language and froze one sentence into the record.)
 */
export type AnalysisManualFailure = Readonly<{
  /** 哪条线：平台那条 0′ 通知的正文要能看出这是新闻解读（R39 §7）。缺省按市场分析。 */
  analysisKind?: AnalysisKind
  runId: string
  failureCode: string
  /** Absent when the failure had no finer cause than its coarse code. */
  failureDetailCode: string | null
  occurredAt: string
}>

type ReasonCopy = Readonly<{ 'zh-CN': string; 'en-US': string }>

/**
 * One sentence per cause a reader can tell apart.
 *
 * The detail codes are the ones `analysisFailureDetail` writes; the coarse codes cover the failures
 * that are our own content rather than the provider's. Everything else falls back to "it did not
 * finish" rather than inventing a cause.
 */
const REASON_COPY: Readonly<Record<string, ReasonCopy>> = Object.freeze({
  'author-not-registered': {
    'zh-CN': '这次分析的作者还没有登记，分析没有开始',
    'en-US': 'the author for this analysis is not registered, so it did not start'
  },
  'analysis-author-not-registered': {
    'zh-CN': '这次分析的作者还没有登记，分析没有开始',
    'en-US': 'the author for this analysis is not registered, so it did not start'
  },
  'upstream-aborted': {
    'zh-CN': '模型服务在生成中途断开了连接',
    'en-US': 'the model service dropped the connection while answering'
  },
  'http-429': {
    'zh-CN': '模型服务正在限流，没有接受这次请求',
    'en-US': 'the model service was rate-limiting and refused the request'
  },
  'connect-failed': {
    'zh-CN': '连不上模型服务',
    'en-US': 'the model service could not be reached'
  },
  'gateway-timeout': {
    'zh-CN': '等了太久，这次调用超时了',
    'en-US': 'the call timed out waiting for an answer'
  },
  // 启动窗口的网络还没就绪：不是配置错、也不是连不上，读者只要稍后重试。
  'network-not-ready': {
    'zh-CN': '网络还没就绪，稍后重试',
    'en-US': 'the network was not ready; try again shortly'
  },
  // 本地模型服务（DSH 子进程）这一层没接住请求：请求根本没发出去。
  // 2026-12-16 真机：启动超时误杀子进程后，所有分析落这两个码，读者面却只剩「未记录原因」。
  'dsh-run-not-started': {
    'zh-CN': '本地模型服务没接住这次请求，稍后重试',
    'en-US': 'the local model service did not take the request; try again shortly'
  },
  'dsh-transport-error': {
    'zh-CN': '连不上本地模型服务（它没在运行），稍后重试',
    'en-US': 'the local model service was not running; try again shortly'
  },
  'dsh-not-ready': {
    'zh-CN': '本地模型服务还没起来，稍后重试',
    'en-US': 'the local model service was still starting; try again shortly'
  },
  'dsh-unavailable': {
    'zh-CN': '本地模型服务没在运行，稍后重试',
    'en-US': 'the local model service was not running; try again shortly'
  },
  'provider-other': {
    'zh-CN': '模型服务返回了错误',
    'en-US': 'the model service returned an error'
  },
  // 供应商答了但拒绝（4xx）：不是「连不上」，读者要查的是模型配置/密钥。
  'http-4xx': {
    'zh-CN': '模型服务拒绝了这次请求（检查模型配置）',
    'en-US': 'the model service rejected the request (check the model settings)'
  },
  'http-5xx': {
    'zh-CN': '模型服务返回了错误',
    'en-US': 'the model service returned an error'
  },
  // 调用前就没选出模型：一次请求都没发出去，不能说成网络或供应商。
  'model-not-selected': {
    'zh-CN': '还没有可用的模型，这次没有开始',
    'en-US': 'no usable model was available, so it did not start'
  },
  'analysis-provider-not-ready': {
    'zh-CN': '模型服务还没准备好（检查模型配置）',
    'en-US': 'the model service is not ready; check the model settings'
  },
  'analysis-invalid-output-schema': {
    'zh-CN': '模型返回的内容不符合要求，这次没有发布',
    'en-US': 'the answer did not match the required format, so it was not published'
  },
  'analysis-invalid-json': {
    'zh-CN': '模型返回的内容不是合法 JSON，这次没有发布',
    'en-US': 'the answer was not valid JSON, so it was not published'
  },
  'analysis-missing-evidence': {
    'zh-CN': '结论与冻结的证据对不上，这次没有发布',
    'en-US': 'the conclusion did not match the frozen evidence, so it was not published'
  },
  'analysis-unsafe-output': {
    'zh-CN': '结论里有不该出现的内容，这次没有发布',
    'en-US': 'the conclusion contained content that may not be published'
  },
  'analysis-storage-failed': {
    'zh-CN': '结论没能写进本地存储',
    'en-US': 'the conclusion could not be saved locally'
  }
})

const FALLBACK_REASON: ReasonCopy = Object.freeze({
  'zh-CN': '这次分析没有完成',
  'en-US': 'this analysis did not finish'
})

/**
 * The sentence the body shows.
 *
 * The detail code wins over the coarse one: `analysis-provider-error` with `upstream-aborted` should
 * say the connection dropped, not "the provider returned an error".
 */
export function manualAnalysisFailureReasonCopy(input: Pick<AnalysisManualFailure, 'failureCode' | 'failureDetailCode'>): ReasonCopy {
  return REASON_COPY[input.failureDetailCode ?? ''] ?? REASON_COPY[input.failureCode] ?? FALLBACK_REASON
}

/**
 * A pure request builder: the same failure always produces the same request field for field, which
 * is what makes "one notice per manual attempt" checkable.
 *
 * The dedupe key is the run id, not a day: two failed presses are two distinct attempts and both
 * deserve an answer. The platform expands the key from the declaration.
 */
export function buildManualAnalysisFailureRequest(
  input: AnalysisManualFailure,
  bindings: ManualFailureNotifierBindings
): NotificationSubmitRequest | undefined {
  const reason = manualAnalysisFailureReasonCopy(input)
  // Both sentences are composed here, from the product's own cause table; the platform's copy
  // table only owns the sentence around them. Undefined means the copy is not there, and a
  // half-composed notice is worse than silence.
  // 平台模板是「你刚才点的那次分析没成：{reason}」；新闻线把「这是新闻解读」放进 reason，
  // 正文才看得出被解读的是一条新闻，而不是一次市场分析。
  const news = input.analysisKind === 'news'
  const rendered = renderPlatformEventCopy({
    eventTypeId: bindings.eventTypeId,
    paramsByLanguage: {
      'zh-CN': { reason: news ? `这是新闻解读，${reason['zh-CN']}` : reason['zh-CN'] },
      'en-US': { reason: news ? `this was a news reading, ${reason['en-US']}` : reason['en-US'] }
    }
  })
  if (rendered === undefined) return undefined
  // The event declares `requiresUserAction`, so a notice without an action is rejected outright.
  // 网络没就绪这一档给「重试」：读者能做的只有稍后再试，确认按钮什么也没告诉他。其余手动
  // 失败仍是确认——run log 是不带入口的审计屏（user 2026-11-11），这条通知只报告事实。
  const action = input.failureDetailCode === 'network-not-ready'
    ? {
        id: 'retry-analysis',
        labelRef: Object.freeze({
          scope: 'product' as const,
          productId: bindings.productId,
          key: bindings.actionKeys.retry
        }),
        kind: 'custom' as const
      }
    : {
        id: 'acknowledge',
        labelRef: Object.freeze({
          scope: 'product' as const,
          productId: bindings.productId,
          key: bindings.actionKeys.acknowledge
        }),
        kind: 'acknowledge' as const
      }
  return {
    eventTypeId: bindings.eventTypeId,
    producerId: bindings.producerId,
    dedupeVars: { builder: 'template', vars: { runId: input.runId } },
    rendered,
    actions: [action],
    occurredAt: input.occurredAt
  }
}

export type AnalysisNotificationSubmit = (request: NotificationSubmitRequest) => Promise<unknown>

/**
 * Submits the notice, swallowing every failure.
 *
 * The run has already been recorded as failed; a notification that cannot be submitted must not
 * turn that into a second, different failure. Same posture as the quota notice.
 */
export async function notifyManualAnalysisFailure(
  submit: AnalysisNotificationSubmit | undefined,
  input: AnalysisManualFailure,
  bindings: ManualFailureNotifierBindings
): Promise<void> {
  if (!submit) return
  const request = buildManualAnalysisFailureRequest(input, bindings)
  if (request === undefined) return
  try {
    // 事件 id 在提交点显式出现（生产者门禁据此证明这条事件真的有人发）。
    await submit({ ...request, eventTypeId: PLATFORM_ANALYSIS_NOTIFICATION_EVENT_IDS.manualFailed })
  } catch {
    // The record is the source of truth; the notice is an addition to it.
  }
}

/**
 * Binds the producer to the wiring the runtime already has.
 *
 * It no longer asks for the reader's language: the notice carries both sentences, so the record
 * cannot be frozen into the language of the day it was written in.
 */
export function createManualFailureNotice(deps: Readonly<{
  submitNotification?: AnalysisNotificationSubmit
  bindings: ManualFailureNotifierBindings
}>): (input: AnalysisManualFailure) => Promise<void> {
  return async (failure) => {
    await notifyManualAnalysisFailure(deps.submitNotification, failure, deps.bindings)
  }
}
