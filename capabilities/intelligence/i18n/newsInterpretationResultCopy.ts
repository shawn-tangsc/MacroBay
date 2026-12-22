import { MARKET_ANALYSIS_ERROR_CODES } from '@capabilities/briefing/browser'
import {
  NEWS_INTERPRETATION_FAILURE_CODES, NEWS_INTERPRETATION_INSUFFICIENT_REASONS,
  type NewsInterpretationFailureCode, type NewsInterpretationInsufficientReason
} from '../contracts/newsInterpretationRequestContracts'

/**
 * 「AI 解读」请求没跑起来时，结果条显示哪一句、给哪个动作（R37 §9.4）。
 *
 * 只返回**文案键与动作 token**：可见文案零字面量，句子由渲染方用 `resolveText` 取。
 * 动作是闭集，界面据此接设置页 / 重试 / 刷新 / 查看原因，不去匹配句子。
 *
 * **表外的码一律落兜底**，不把 `analysis-*` 全量直通：界面每加一个码就要加一句，而多数码
 * 读者无从行动（先例：`analysisManualFailureNotifier` 的兜底句）。
 */
export type NewsInterpretationResultAction =
  | 'open-settings'
  | 'retry'
  | 'refresh'
  | 'details'
  | null

type CopyEntry = Readonly<{ sentenceKey: string; action: NewsInterpretationResultAction; actionKey?: string }>

const BASE = 'pages.intelligence.portal.dashboard.newsInterpretationResult'
const state = (code: string): CopyEntry => ({
  sentenceKey: `${BASE}.states.${code}.sentence`,
  action: ACTIONS[code] ?? null,
  ...(ACTIONS[code] ? { actionKey: `${BASE}.states.${code}.action` } : {})
})
const insufficient = (reason: NewsInterpretationInsufficientReason): CopyEntry => state(`insufficient-facts:${reason}`)
const ACTIONS: Readonly<Record<string, NewsInterpretationResultAction>> = Object.freeze({
  'analysis-not-enabled': 'open-settings',
  'analysis-provider-not-ready': 'open-settings',
  'analysis-initial-request-unavailable': 'retry',
  'analysis-initial-request-failed': 'retry',
  'analysis-event-group-not-found': 'refresh',
  'insufficient-facts:trigger-evidence-missing': 'details',
  'insufficient-facts:market-facts-below-minimum': 'details',
  // 这条新闻已经不在库里：重试还是找不到，能做的只有刷新列表（重新读库）。
  'item-not-found': 'refresh',
  // 运行被打断/卡住：它没跑完，重试是唯一有用的动作（设置、刷新、看原因都不对路）。
  [MARKET_ANALYSIS_ERROR_CODES.runInterrupted]: 'retry'
})

const BY_CODE: Readonly<Record<NewsInterpretationFailureCode, CopyEntry>> = Object.freeze({
  [NEWS_INTERPRETATION_FAILURE_CODES.notEnabled]: state(NEWS_INTERPRETATION_FAILURE_CODES.notEnabled),
  [NEWS_INTERPRETATION_FAILURE_CODES.providerNotReady]: state(NEWS_INTERPRETATION_FAILURE_CODES.providerNotReady),
  [NEWS_INTERPRETATION_FAILURE_CODES.requestUnavailable]: state(NEWS_INTERPRETATION_FAILURE_CODES.requestUnavailable),
  [NEWS_INTERPRETATION_FAILURE_CODES.requestFailed]: state(NEWS_INTERPRETATION_FAILURE_CODES.requestFailed),
  [NEWS_INTERPRETATION_FAILURE_CODES.eventGroupNotFound]: state(NEWS_INTERPRETATION_FAILURE_CODES.eventGroupNotFound)
})

/** 写端点两个「本来就不该开始」的结局：与失败码、与兜底句都不是同一句话。 */
export type NewsInterpretationResultState = 'no-judgment' | 'not-eligible'
/**
 * `not-eligible` 里**读者该看到另一句话**的原因各有自己的句子；其余仍落通用那一句。
 *
 * `item-not-found` 必须在这里：它说的是「这条新闻我们找不到」（库和内存都没有），而通用那句说的
 * 是「这条不该单独解读」——两件事，把「没有」说成「不够格」就是让读者以为自己做错了什么。
 */
export type NewsInterpretationResultNotEligibleReason = 'news-title-not-recorded' | 'item-not-found'

const BY_STATE: Readonly<Record<NewsInterpretationResultState, CopyEntry>> = Object.freeze({
  'no-judgment': state('no-judgment'),
  'not-eligible': state('not-eligible')
})

/**
 * 运行自己的码（不是写端点那套闭集）。`lastRun` 只带 failureCode、不带 detail：
 * 中断/卡住共用一句；`analysis-event-stale` 与合法低分（`lastRun.status === 'skipped'`）
 * 不是失败，复用现有原因句且不给动作；低于门槛同码的 `failed`（score-missing）仍落兜底。
 */
const BY_NOT_ELIGIBLE_REASON: Readonly<Record<NewsInterpretationResultNotEligibleReason, CopyEntry>> = Object.freeze({
  // 结构性原因：标题没落库。重试无用（所以 `action: null`），也不能并进「不在范围内」——
  // 那条说的是「这条不该解读」，这条说的是「我们没把它叫什么记下来」。
  'news-title-not-recorded': state('news-title-not-recorded'),
  // 库里和内存里都没有这一条：这是「找不到」，不是「不够格」。重试同样无用（行已经不在）。
  'item-not-found': state('item-not-found')
})

const BY_RUN_FAILURE_CODE: Readonly<Record<string, CopyEntry>> = Object.freeze({
  [MARKET_ANALYSIS_ERROR_CODES.runInterrupted]: state(MARKET_ANALYSIS_ERROR_CODES.runInterrupted),
  [MARKET_ANALYSIS_ERROR_CODES.authorNotRegistered]: state(MARKET_ANALYSIS_ERROR_CODES.authorNotRegistered),
  [MARKET_ANALYSIS_ERROR_CODES.eventStale]: state(MARKET_ANALYSIS_ERROR_CODES.eventStale),
  [MARKET_ANALYSIS_ERROR_CODES.newsScoreBelowThreshold]: state(MARKET_ANALYSIS_ERROR_CODES.newsScoreBelowThreshold),
  // 平台重启对账写 `stale + restart-expired`：句子属于「已过期」，不是「事件已过时效」。
  'restart-expired': {
    sentenceKey: 'pages.intelligence.portal.analysisTimeline.failure.details.restart-expired',
    action: null
  }
})

const BY_INSUFFICIENT: Readonly<Record<NewsInterpretationInsufficientReason, CopyEntry>> = Object.freeze({
  [NEWS_INTERPRETATION_INSUFFICIENT_REASONS.triggerEvidenceMissing]: insufficient(NEWS_INTERPRETATION_INSUFFICIENT_REASONS.triggerEvidenceMissing),
  [NEWS_INTERPRETATION_INSUFFICIENT_REASONS.marketFactsBelowMinimum]: insufficient(NEWS_INTERPRETATION_INSUFFICIENT_REASONS.marketFactsBelowMinimum)
})

const FALLBACK: CopyEntry = Object.freeze({ sentenceKey: `${BASE}.fallback.sentence`, action: null })

export function newsInterpretationResultCopy(input: Readonly<{
  /** 写端点的 `no-judgment` / `not-eligible`：不是失败，是「本来就不该开始」。 */
  state?: string
  failureCode?: string
  /** `lastRun` 的运行终态（`skipped` / `stale` / `failed` …）；写端点请求没有这一项。 */
  status?: string
  /** 只在 `insufficient-facts` 这一档有意义。 */
  insufficientReason?: string
  /** 只在 `not-eligible` 这一档有意义：能给出读者能用的原因时用它的句子。 */
  notEligibleReason?: string
}>): CopyEntry {
  if (input.notEligibleReason !== undefined && input.notEligibleReason in BY_NOT_ELIGIBLE_REASON) {
    return BY_NOT_ELIGIBLE_REASON[input.notEligibleReason as NewsInterpretationResultNotEligibleReason]
  }
  if (input.state !== undefined && input.state in BY_STATE) return BY_STATE[input.state as NewsInterpretationResultState]
  // 只拿到运行终态（没有 failureCode）时也认得出「已跳过 / 已过时效」：这两个结局不是失败。
  if (input.failureCode === undefined && input.status === 'skipped') {
    return BY_RUN_FAILURE_CODE[MARKET_ANALYSIS_ERROR_CODES.newsScoreBelowThreshold]
  }
  if (input.failureCode !== undefined && input.failureCode in BY_CODE) return BY_CODE[input.failureCode as NewsInterpretationFailureCode]
  if (input.failureCode !== undefined && input.failureCode in BY_RUN_FAILURE_CODE) {
    // 同码两态：只有 `skipped` 才是「已跳过」；`failed`（score-missing）留给兜底，不冒充正常跳过。
    if (
      input.failureCode === MARKET_ANALYSIS_ERROR_CODES.newsScoreBelowThreshold
      && input.status !== 'skipped'
    ) return FALLBACK
    return BY_RUN_FAILURE_CODE[input.failureCode]
  }
  if (input.insufficientReason !== undefined && input.insufficientReason in BY_INSUFFICIENT) {
    return BY_INSUFFICIENT[input.insufficientReason as NewsInterpretationInsufficientReason]
  }
  return FALLBACK
}

/** 所有会出句子的键（守卫用例逐条解析，确保两种语言都真有这两句）。 */
export const newsInterpretationResultCopyKeys: readonly string[] = Object.freeze([
  ...Object.values(BY_STATE).map(entry => entry.sentenceKey),
  ...Object.values(BY_NOT_ELIGIBLE_REASON).map(entry => entry.sentenceKey),
  ...Object.values(BY_CODE).map(entry => entry.sentenceKey),
  ...Object.values(BY_RUN_FAILURE_CODE).map(entry => entry.sentenceKey),
  ...Object.values(BY_INSUFFICIENT).map(entry => entry.sentenceKey),
  FALLBACK.sentenceKey
])
