import type { NewsInterpretationRecord } from '../../../contracts/newsInterpretationContracts'
import type { NewsWorkLogJudgement } from '../../../contracts/newsWorkLogContent'
import {
  buildNewsDeepReviewPackage,
  type NewsDeepReviewPackage
} from '../../../contracts/newsDeepReviewPackage'
import type { NewsDeepReviewStore } from './newsDeepReviewStore'

/**
 * 新闻判读落库之后的一跳：申猴判了「转深评」就打成包交给巳蛇线（Chief 2026-12-12）。
 *
 * 输入只取**这一次运行手里真有的事实**：
 * - `summary.newsInterpretation`：判读记录（itemId / what / reading / outlook / deepReview）；
 * - `summary.conclusion` 三段：快评正文；
 * - 线里算好的标题与原文链接（快照触发事实给的，缺就不带）；
 * - 评分库的判定读口（影响市场 / 谁最关心 / 价值句 / 中文标题）。
 *
 * 判据只有一条：`deepReview.transfer === true`。`false` 或整格缺席 → **什么都不做**
 * （不写行、不记错、不写「没转」——没有这次转出就是没有这一行）。
 *
 * 金额、条数这类「没有就不带」的字段由 `buildNewsDeepReviewPackage` 收口；这里只做映射，
 * 不自造句子、不补空串。
 */
export type NewsDeepReviewRunSummary = Readonly<{
  id: string
  createdAt: string
  analysisRunId?: string
  conclusion?: Readonly<{ summary?: string; change?: string; causalChain?: string }>
  newsInterpretation?: NewsInterpretationRecord
}>

export type NewsDeepReviewRunInput = Readonly<{
  summary: NewsDeepReviewRunSummary
  itemId: string
  /** 线里从快照触发事实取到的标题（快照缺就不传）。 */
  title?: string
  /** 同上：原文链接（快照缺就不传）。 */
  sourceUrl?: string
  /** 快照计数；拿不到就不传。 */
  snapshot?: Readonly<{ asOf?: string; factsCount?: number; evidenceCount?: number }>
  /** 评分库判定（影响市场 / 谁最关心 / 价值句 / 中文标题）；读不到就不传。 */
  judgement?: NewsWorkLogJudgement
}>

function joinedParagraphs(summary: NewsDeepReviewRunSummary): string | undefined {
  const parts = [summary.conclusion?.summary, summary.conclusion?.change, summary.conclusion?.causalChain]
    .filter((part): part is string => typeof part === 'string' && part.trim() !== '')
  return parts.length === 0 ? undefined : parts.join('\n\n')
}

/** 判「转深评」才出包；其余（否 / 缺席 / 身份缺）返回 `undefined`。 */
export function newsDeepReviewPackageOfRun(input: NewsDeepReviewRunInput): NewsDeepReviewPackage | undefined {
  const record = input.summary.newsInterpretation
  if (record === undefined) return undefined
  const deepReview = record.deepReview
  if (deepReview === undefined || deepReview.transfer !== true) return undefined
  const title = input.title ?? input.judgement?.titleZh ?? input.judgement?.title
  return buildNewsDeepReviewPackage({
    runId: input.summary.analysisRunId ?? record.runId,
    itemId: input.itemId,
    title: title ?? '',
    createdAt: input.summary.createdAt,
    facts: record.what.action,
    tags: { impactTargets: input.judgement?.markets },
    marketImpacts: input.judgement?.markets,
    ...(input.judgement?.audience === undefined
      ? {}
      : { audience: { who: input.judgement.audience, ...(input.judgement.valueLine === undefined ? {} : { valueLine: input.judgement.valueLine }) } }),
    ...(input.sourceUrl === undefined ? {} : { sourceUrl: input.sourceUrl }),
    ...(input.snapshot === undefined ? {} : { snapshot: input.snapshot }),
    ...(joinedParagraphs(input.summary) === undefined ? {} : { quickRead: joinedParagraphs(input.summary) }),
    ...(deepReview.reason === undefined ? {} : { reason: deepReview.reason })
  })
}

/**
 * 转出（含每日上限与去重，全在 store 里，这里不再算一遍）。
 * 返回 `undefined` 表示「这一次不该转」（判否 / 缺件）；store 抛错由调用方那层接住并记日志，
 * **不许让一次转出失败把一次成功的判读判死**。
 */
export function transferNewsDeepReview(input: Readonly<{
  store: NewsDeepReviewStore
  run: NewsDeepReviewRunInput
  now: string
  timeZone: string
}>): ReturnType<NewsDeepReviewStore['transfer']> | undefined {
  const pkg = newsDeepReviewPackageOfRun(input.run)
  if (pkg === undefined) return undefined
  return input.store.transfer({ package: pkg, now: input.now, timeZone: input.timeZone })
}
