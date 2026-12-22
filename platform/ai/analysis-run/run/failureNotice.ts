import type { NotificationSubmitRequest } from '@platform/notifications/contracts/notificationContracts'

import type { AnalysisKind } from '../contracts/analysisKinds'

/** 产品通知绑定（事件 id、产品动作键、产品/页面 id、生产者 job id）：由产品装配注入，平台不写死。 */
export type AnalysisFailureNoticeBindings = Readonly<{
  eventTypeId: string
  producerId: string
  productId: string
  timelinePageId: string
  actionKeys: Readonly<{
    retry: string
    timeline: string
    checkModel: string
    checkModelSettings: string
  }>
}>

/**
 * 分析没跑成时发一条应用内通知（用户 2026-11-17「失败了，怎么不报应用内通知出来」）。
 *
 * 三条口径来自产品（2026-11-18 签署），实现只照做：
 * 1. **手动触发 → 每次都发**：读者就在应用里等，失败必须有人回答。连点由入队单飞挡在冻结前，
 *    所以同一次点击不会产生第二条运行。
 * 2. **自动运行 → 只报链路级**：同一组连续 3 次失败，或最近一次成功之后 2 小时零成功。逐次不发。
 * 3. **聚合**：自动按 30 分钟窗口 + 同一 failureCode 合成一条（键里带 `bucket30m`），次数由平台的
 *    合并计数给；**不同 failureCode 键不同，绝不合并**——读者要做的事不一样。
 *    「同一 failureCode 最多 4 条」用的是平台的 `dailyLimit`，单位是**读者日**，不是滚动 24 小时。
 *
 * 动作只由「谁触发 + 失败事实」决定，不由文案猜：
 * - `connect-failed`（传输层证明连接断）才叫连接类，给「检查模型连接」；
 * - `network-not-ready` 单独一档：只给重试，正文说「网络还没就绪」；
 * - `model-not-selected`（启动时没选出模型，一次请求都没发）单独一档：给「检查模型连接」级的设置入口，
 *   但正文要说「还没有可用的模型」，不能说成网络问题；
 * - `http-4xx`：供应商**答了**并拒绝这次请求，正文写「拒绝了这次请求」，不给「没连上」；
 * - 其余 provider 事实（5xx / 429 / 超时 / 网关切断）：给重试，正文不指网络。
 * 不按粗码一刀切：同一个 `analysis-provider-error` 下面，这几种失败要读者做的事不一样。
 */
export type AnalysisFailureNoticeInput = Readonly<{
  /** `manual` = 读者点名要的那次（含按条解读）；其余都算自动。 */
  kind: 'manual' | 'automatic'
  /** 哪条线的运行：通知正文要能看出被解读的是一条新闻还是一次市场分析（R39 §7）。 */
  analysisKind?: AnalysisKind
  runId: string
  eventGroupId: string
  triggerKey: string
  failureCode: string | null
  failureDetailCode: string | null
  occurredAt: string
}>

export type AnalysisFailureClass = 'author-not-registered' | 'connection' | 'network' | 'not-ready' | 'service' | 'provider-rejected' | 'provider' | 'other'

/**
 * 本地模型服务（DSH 子进程）这一层没接住请求的码。
 *
 * 2026-12-16 真机：子进程被启动超时误杀之后，所有分析落 `dsh-run-not-started` /
 * `dsh-transport-error`。它们既不是「网络没就绪」，也不是「供应商返回错误」——请求根本没发出去，
 * 读者要做的是等本地服务起来再重试。归进 `provider` 会让正文说「模型服务返回了错误」，
 * 与事实相反。
 */
const LOCAL_SERVICE_DETAILS: ReadonlySet<string> = new Set([
  'dsh-run-not-started',
  'dsh-transport-error',
  'dsh-not-ready',
  'dsh-unavailable'
])

/**
 * 失败类别只看**事实**，不看粗码。
 *
 * `analysis-provider-error` 曾经整体算「连接类」，于是「供应商返回 4xx」也被写成
 * 「没有连上模型服务」——请求明明到了服务端并拿到了回答。分类顺序按证据强弱：
 * 启动门 → 没选出模型 → 传输层断开 → 供应商拒绝 → 供应商/网关错误 → 其余。
 */
export function classifyAnalysisFailure(input: Pick<AnalysisFailureNoticeInput, 'failureCode' | 'failureDetailCode'>): AnalysisFailureClass {
  const detail = input.failureDetailCode
  if (detail === 'author-not-registered') return 'author-not-registered'
  if (detail === 'network-not-ready') return 'network'
  if (detail === 'model-not-selected' || input.failureCode === 'analysis-provider-not-ready') return 'not-ready'
  if (detail !== null && LOCAL_SERVICE_DETAILS.has(detail)) return 'service'
  if (detail === 'connect-failed') return 'connection'
  if (detail === 'http-4xx') return 'provider-rejected'
  if (input.failureCode === 'analysis-provider-error' || input.failureCode === 'analysis-timeout') return 'provider'
  return 'other'
}

/** 手动 = 读者按下的那条路径（`manual.*` 与按条解读的 `news.manual`）。 */
export function isManualTriggerKey(triggerKey: string): boolean {
  return triggerKey === 'news.manual' || triggerKey.startsWith('manual.')
}

export const analysisFailureNoticePolicy = Object.freeze({
  /** 自动失败 30 分钟一个窗口：同一 failureCode 在同一个窗口里只发一条。 */
  automaticBucketMs: 30 * 60 * 1_000,
  /** 链路级的两个门槛（产品口径）：连续失败 3 次，或最近一次成功后 2 小时零成功。 */
  consecutiveFailureLimit: 3,
  silentAfterSuccessMs: 2 * 60 * 60 * 1_000
})

/** 30 分钟窗口的标识：窗口起点，UTC 分钟对齐，窗口内恒定。 */
export function automaticFailureBucket(occurredAt: string): string {
  const ms = Date.parse(occurredAt)
  const aligned = Math.floor(ms / analysisFailureNoticePolicy.automaticBucketMs) * analysisFailureNoticePolicy.automaticBucketMs
  return new Date(aligned).toISOString()
}

/** 自动失败该不该报：连续失败够 3 次，或距最近一次成功已超过 2 小时（且这一次仍是失败）。 */
export function shouldReportAutomaticFailure(input: Readonly<{
  occurredAt: string
  /** 同一组里、这一次之前的运行，按 queuedAt 从新到旧。 */
  history: readonly Readonly<{ status: string; completedAt: string | null; queuedAt: string }>[]
}>): boolean {
  const nowMs = Date.parse(input.occurredAt)
  let consecutive = 0
  let lastSuccessMs: number | null = null
  for (const run of input.history) {
    if (run.status === 'succeeded') { lastSuccessMs = Date.parse(run.completedAt ?? run.queuedAt); break }
    if (run.status === 'failed' || run.status === 'invalid-output') consecutive += 1
  }
  // 这一次本身也算一次失败。
  if (consecutive + 1 >= analysisFailureNoticePolicy.consecutiveFailureLimit) return true
  if (lastSuccessMs === null) return false
  return Number.isFinite(lastSuccessMs) && nowMs - lastSuccessMs >= analysisFailureNoticePolicy.silentAfterSuccessMs
}

function deeplinkForTimeline(eventGroupId: string, bindings: AnalysisFailureNoticeBindings) {
  return {
    scope: 'product' as const, productId: bindings.productId, pageId: bindings.timelinePageId,
    entityType: 'analysis-event-group', entityId: eventGroupId
  }
}

const checkModelDeeplink = { scope: 'platform' as const, settingsSectionId: 'models' }

export function buildAnalysisFailureRequest(
  input: AnalysisFailureNoticeInput,
  bindings: AnalysisFailureNoticeBindings
): NotificationSubmitRequest {
  const failureClass = classifyAnalysisFailure(input)
  // 成品句子在源头拼（与 `taskFailureNotifier` 同一姿态）：产品事件的文案不在平台表里，
  // 提交时把两种语言一次备好，读取端按读者当前语言挑——成品句和「存键」两种形状，平台都收。
  // 正文按 kind 说清是哪一类（R39 §7）：一条新闻的解读失败，不能说成「时间轴里能看到」。
  const news = input.analysisKind === 'news'
  const body = failureBody(failureClass, news)
  const rendered = news ? {
    'zh-CN': {
      title: '新闻解读没能生成',
      body: body['zh-CN'],
      reason: '新闻解读失败了，而你在等它的结果。'
    },
    'en-US': {
      title: 'News reading did not run',
      body: body['en-US'],
      reason: 'A news reading failed while you were waiting for it.'
    }
  } as const : {
    'zh-CN': {
      title: '分析没能生成',
      body: body['zh-CN'],
      reason: failureReason(failureClass)['zh-CN']
    },
    'en-US': {
      title: 'Analysis did not run',
      body: body['en-US'],
      reason: failureReason(failureClass)['en-US']
    }
  } as const
  // 「期间还有 N 次」不写进模板：次数由平台的合并计数统一说，两个数会打架。
  // 键带 detail：同一个粗码下「网络没就绪」和「连不上」是读者要做两件事的两种失败，
  // 合并会让后发生的那条消失。
  const identity = input.kind === 'manual'
    ? `manual:${input.runId}`
    : `${input.triggerKey}:${input.failureCode ?? 'unknown'}:${input.failureDetailCode ?? 'unknown'}:${automaticFailureBucket(input.occurredAt)}`
  const retryAction = {
    id: 'retry-analysis', kind: 'custom' as const,
    labelRef: { scope: 'product' as const, productId: bindings.productId, key: bindings.actionKeys.retry }
  }
  const timelineAction = {
    id: 'view-timeline', kind: 'open' as const, deeplink: deeplinkForTimeline(input.eventGroupId, bindings),
    labelRef: { scope: 'product' as const, productId: bindings.productId, key: bindings.actionKeys.timeline }
  }
  const checkModelAction = {
    id: 'check-model', kind: 'open' as const, deeplink: checkModelDeeplink,
    labelRef: { scope: 'product' as const, productId: bindings.productId, key: bindings.actionKeys.checkModel }
  }
  // 「检查模型设置」：供应商答了但拒绝 / 没选出模型时要去的地方。与「检查连接」分开，
  // 否则 401 和「没选模型」都会把读者送到网络设置上。
  const checkModelSettingsAction = {
    id: 'check-model-settings', kind: 'open' as const, deeplink: checkModelDeeplink,
    labelRef: { scope: 'product' as const, productId: bindings.productId, key: bindings.actionKeys.checkModelSettings }
  }
  const actions: NotificationSubmitRequest['actions'] = failureClass === 'connection'
    // 传输层证明连接断：读者要做的是查配置/网络。
    ? [checkModelAction]
    // 启动窗口的网络没就绪：稍后会好，动作只有「重试」。
    : failureClass === 'network'
      ? [retryAction]
      // 本地模型服务没起来：请求没发出去，读者能做的是稍后重试（服务起来后同一次重试就成立）。
      : failureClass === 'service'
        ? [retryAction]
        // 没选出模型 / 供应商明确拒绝：读者要做的是看模型配置，不是重试到天荒地老。
        : failureClass === 'not-ready' || failureClass === 'provider-rejected'
          ? [checkModelSettingsAction]
        // 其余（供应商/网关错误）与「其他失败」同一条动作规则：
        // 新闻解读不进时间轴——动作只有「重试」，不给「查看时间轴」（那条 deeplink 里没有这条解读）。
        // 新闻解读**两种来路都给重试**（2026-12-09 `missing-action` 2 条）：这条事件声明了
        // `requiresUserAction`，动作数组为空会被平台整条拒（`notification.missing-action`），
        // 读者一条失败通知都收不到。自动那条不给「查看时间轴」是成立的（新闻解读不进时间轴），
        // 但「重试」对两种来路都成立——读者就是想让这条再跑一次。
        : news
          ? [retryAction]
          : input.kind === 'manual'
            ? [retryAction, timelineAction]
            : [timelineAction]
  return {
    eventTypeId: bindings.eventTypeId,
    producerId: bindings.producerId,
    dedupeVars: { builder: 'template', vars: { identity } },
    rendered,
    actions,
    occurredAt: input.occurredAt
  }
}

/**
 * 正文按失败类别说清读者能做什么。三件事分开说：
 * 网络没就绪（还没到）、没有可用模型（配置问题，一次都没发）、供应商答了但拒绝（不是网络）。
 */
function failureBody(
  failureClass: AnalysisFailureClass,
  news: boolean
): Readonly<{ 'zh-CN': string; 'en-US': string }> {
  if (failureClass === 'author-not-registered') {
    return {
      'zh-CN': '这次分析的作者还没有登记，分析没有开始。',
      'en-US': 'The author for this analysis is not registered, so it did not start.'
    }
  }
  if (failureClass === 'network') {
    return {
      'zh-CN': '网络还没就绪，稍后重试。',
      'en-US': 'The network is not ready yet; try again shortly.'
    }
  }
  if (failureClass === 'not-ready') {
    return news
      ? {
        'zh-CN': '还没有可用的模型，这条新闻的解读没有开始。到设置里确认所选模型可用后再试。',
        'en-US': 'No usable model was available, so this news reading did not start. Check that the selected model is available in settings, then try again.'
      }
      : {
        'zh-CN': '还没有可用的模型，这次分析没有开始。到设置里确认所选模型可用后再试。',
        'en-US': 'No usable model was available, so this analysis did not start. Check that the selected model is available in settings, then try again.'
      }
  }
  if (failureClass === 'service') {
    return news
      ? {
        'zh-CN': '本地模型服务这次没有接住请求，这条新闻的解读没有开始，稍后重试。',
        'en-US': 'The local model service did not take this request, so this news reading did not start. Try again shortly.'
      }
      : {
        'zh-CN': '本地模型服务这次没有接住请求，分析没有开始，稍后重试。',
        'en-US': 'The local model service did not take this request, so this analysis did not start. Try again shortly.'
      }
  }
  if (failureClass === 'connection') {
    return news
      ? {
        'zh-CN': '这次没有连上模型服务，所以没有得出这条新闻的解读。检查模型配置或网络后可以重试。',
        'en-US': 'The model service could not be reached, so no reading of this news item was produced. Check the model settings or your network, then try again.'
      }
      : {
        'zh-CN': '这次没有连上模型服务，所以没有得出解读。检查模型配置或网络后可以重试。',
        'en-US': 'The model service could not be reached, so no reading was produced. Check the model settings or your network, then try again.'
      }
  }
  if (failureClass === 'provider-rejected') {
    return news
      ? {
        'zh-CN': '模型服务拒绝了这次请求，所以没有得出这条新闻的解读。检查模型配置后再试。',
        'en-US': 'The model service rejected this request, so no reading of this news item was produced. Check the model settings, then try again.'
      }
      : {
        'zh-CN': '模型服务拒绝了这次请求，所以没有得出解读。检查模型配置后再试。',
        'en-US': 'The model service rejected this request, so no reading was produced. Check the model settings, then try again.'
      }
  }
  if (failureClass === 'provider') {
    return news
      ? {
        'zh-CN': '模型服务这次返回了错误，这次新闻解读没有完成，稍后可以重试。',
        'en-US': 'The model service returned an error, so this news reading did not finish. Try again shortly.'
      }
      : {
        'zh-CN': '模型服务这次返回了错误，分析没有完成，稍后可以重试。',
        'en-US': 'The model service returned an error, so this analysis did not finish. Try again shortly.'
      }
  }
  return news
    ? {
      'zh-CN': '这次新闻解读没有完成，可以在新闻抽屉里重试。',
      'en-US': 'This news reading did not finish; you can retry from the news drawer.'
    }
    : {
      'zh-CN': '这次分析没有完成，时间轴里能看到失败与重试。',
      'en-US': 'This analysis did not finish; the timeline shows the failure and the retry.'
    }
}

/** 「为什么收到这条通知」：与正文同一套类别，不再整类写成「分析失败了」。 */
function failureReason(failureClass: AnalysisFailureClass): Readonly<{ 'zh-CN': string; 'en-US': string }> {
  if (failureClass === 'author-not-registered') {
    return {
      'zh-CN': '分析的作者还没有登记，这次分析没有开始。',
      'en-US': 'The author for this analysis is not registered, so it did not start.'
    }
  }
  if (failureClass === 'network') {
    return {
      'zh-CN': '启动时网络还没就绪，这次分析没有开始。',
      'en-US': 'The network was not ready when this analysis started.'
    }
  }
  if (failureClass === 'not-ready') {
    return {
      'zh-CN': '还没有可用的模型，这次分析没有开始。',
      'en-US': 'No usable model was available, so this analysis did not start.'
    }
  }
  if (failureClass === 'service') {
    return {
      'zh-CN': '本地模型服务没有接住这次请求，分析没有开始。',
      'en-US': 'The local model service did not take the request, so the analysis did not start.'
    }
  }
  if (failureClass === 'connection') {
    return {
      'zh-CN': '分析没能连上模型服务。',
      'en-US': 'The analysis could not reach the model service.'
    }
  }
  if (failureClass === 'provider-rejected') {
    return {
      'zh-CN': '模型服务拒绝了这次请求。',
      'en-US': 'The model service rejected the request.'
    }
  }
  if (failureClass === 'provider') {
    return {
      'zh-CN': '模型服务返回了错误。',
      'en-US': 'The model service returned an error.'
    }
  }
  return {
    'zh-CN': '分析失败了，而你在等它的结果。',
    'en-US': 'An analysis failed while you were waiting for it.'
  }
}

/** 提交失败一律吞掉：运行已经记成失败了，通知发不出去不该再制造第二个失败。 */
export async function notifyAnalysisFailure(
  submit: ((request: NotificationSubmitRequest) => Promise<unknown>) | undefined,
  input: AnalysisFailureNoticeInput,
  bindings: AnalysisFailureNoticeBindings
): Promise<void> {
  if (!submit) return
  try { await submit(buildAnalysisFailureRequest(input, bindings)) } catch { /* 记录是事实，通知是加法 */ }
}
