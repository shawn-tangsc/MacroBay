import type { NewsInterpretationEvidenceScope } from './newsSentimentUiContracts'

/**
 * 按条「AI 解读」的请求结果契约（R37 §9.4）。
 *
 * 端点为两件事负责：请求能不能排上、排上了是哪一条运行。模型跑成没跑成不归它（那是结果条与
 * 失败通知的事）。码是闭集：表外的码一律落默认，**不许把 `analysis-*` 全量直通**——界面每加一个
 * 码就要加一句，而多数码读者无从行动。
 */
export const NEWS_INTERPRETATION_FAILURE_CODES = Object.freeze({
  notEnabled: 'analysis-not-enabled',
  providerNotReady: 'analysis-provider-not-ready',
  requestUnavailable: 'analysis-initial-request-unavailable',
  requestFailed: 'analysis-initial-request-failed',
  eventGroupNotFound: 'analysis-event-group-not-found'
} as const)

export type NewsInterpretationFailureCode = (typeof NEWS_INTERPRETATION_FAILURE_CODES)[keyof typeof NEWS_INTERPRETATION_FAILURE_CODES]

/** 事实不够时还能说清是哪一种——两份可查原因都指向「我们的问题」，阅读动作是「查看原因」。 */
export const NEWS_INTERPRETATION_INSUFFICIENT_REASONS = Object.freeze({
  triggerEvidenceMissing: 'trigger-evidence-missing',
  marketFactsBelowMinimum: 'market-facts-below-minimum'
} as const)

export type NewsInterpretationInsufficientReason = (typeof NEWS_INTERPRETATION_INSUFFICIENT_REASONS)[keyof typeof NEWS_INTERPRETATION_INSUFFICIENT_REASONS]

/** 本来就不该单独解读的三档：条目不存在 / 源不在覆盖范围 / 过不了可分析过滤。 */
export const NEWS_INTERPRETATION_NOT_ELIGIBLE_REASONS = Object.freeze({
  itemNotFound: 'item-not-found',
  sourceNotCovered: 'source-not-covered',
  itemNotEligible: 'item-not-eligible',
  /**
   * 条目在库里、标题却没落库（v5 之前的行）。
   *
   * 与 `item-not-found` 是两件事：这条新闻**存在**，只是我们没把它叫什么记下来。身份行
   * 「…… 收到 来源：标题」少一半读者读不懂，所以宁可明说，也不拼一个空标题蒙过去。
   */
  titleNotRecorded: 'news-title-not-recorded'
} as const)

export type NewsInterpretationNotEligibleReason = (typeof NEWS_INTERPRETATION_NOT_ELIGIBLE_REASONS)[keyof typeof NEWS_INTERPRETATION_NOT_ELIGIBLE_REASONS]

/** `not-ready` 与 `failed` 的闭集（§9.4）：表外的码一律落默认，不把 `analysis-*` 全量直通。 */
export type NewsInterpretationNotReadyCode =
  | typeof NEWS_INTERPRETATION_FAILURE_CODES.notEnabled
  | typeof NEWS_INTERPRETATION_FAILURE_CODES.providerNotReady
  | typeof NEWS_INTERPRETATION_FAILURE_CODES.requestUnavailable

export type NewsInterpretationFailedCode =
  | typeof NEWS_INTERPRETATION_FAILURE_CODES.requestFailed
  | typeof NEWS_INTERPRETATION_FAILURE_CODES.eventGroupNotFound

/**
 * 写端点 `marketAnalysis.requestNewsInterpretation` 的结果（§1.1）。
 *
 * `already-available` 与只读的 `available` 同一个收窄规则：`summaryId` 必填，且它指向的那条摘要
 * 必须真的读得到——否则渲染不出正文就是「成功但空节」。
 */
export type NewsInterpretationRequestResult =
  | Readonly<{ state: 'queued'; itemId: string; runId?: string }>
  | Readonly<{
    state: 'already-available'
    itemId: string
    runId: string
    summaryId: string
    generatedAt: string
    snapshotHash: string
    dataAsOf: string
    evidenceScope: NewsInterpretationEvidenceScope
    evidenceFingerprint: string
  }>
  | Readonly<{ state: 'in-flight'; itemId: string; runId?: string }>
  | Readonly<{ state: 'no-judgment'; itemId: string }>
  | Readonly<{
    state: 'insufficient-facts'
    itemId: string
    details: Readonly<{
      reason: NewsInterpretationInsufficientReason
      /** 具体是哪一步没建出证据（`item-not-found` / `no-group` / `fingerprint-timeout` / 上游 errorCode）。
       *  读者句子仍用 `reason`；这一项给界面与日志定位，不再只剩「建不出来」。 */
      detail?: string
      marketFactCount?: number
      minimum?: number
    }>
  }>
  | Readonly<{ state: 'not-eligible'; itemId: string; reason: NewsInterpretationNotEligibleReason }>
  | Readonly<{ state: 'not-ready'; itemId: string; failureCode: NewsInterpretationNotReadyCode }>
  | Readonly<{ state: 'failed'; itemId: string; failureCode: NewsInterpretationFailedCode }>
