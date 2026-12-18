import {
  buildNewsDeepReviewPackage,
  type NewsDeepReviewPackage
} from '../../../contracts/newsDeepReviewPackage'
import type { NewsDeepReviewStore } from './newsDeepReviewStore'
import type { NewsMaterials } from '@capabilities/intelligence'

/**
 * 新闻判读落库之后的一跳：申猴判了「转深评」就打成包交给巳蛇线。
 *
 * 用户 2026-12-13：深评的入参**只从素材表按字段取**，不再读整段原文、不在这里二次解析。
 * 素材表里有什么就取什么，缺的字段不写（`buildNewsDeepReviewPackage` 收口空串/空数组）。
 *
 * 判据只有一条：素材里的 `deep_review_transfer === true`。没有这一格 / false → 什么都不做
 * （不写行、不记错、不写「没转」）。
 */
export type NewsDeepReviewRunInput = Readonly<{
  runId: string
  itemId: string
  createdAt: string
  /** 这条新闻的素材（按字段读出）；没有素材＝这次不转，不回头解析原文。 */
  materials: NewsMaterials | undefined
  /** 线里从快照触发事实取到的标题（快照缺就不传）；优先于素材里的标题。 */
  title?: string
  /** 同上：原文链接（快照缺就不传）。 */
  sourceUrl?: string
  /** 快照计数；拿不到就不传。 */
  snapshot?: Readonly<{ asOf?: string; factsCount?: number; evidenceCount?: number }>
}>

/** 判「转深评」才出包；其余（否 / 没素材 / 身份缺）返回 `undefined`。 */
export function newsDeepReviewPackageOfRun(input: NewsDeepReviewRunInput): NewsDeepReviewPackage | undefined {
  const materials = input.materials
  if (materials === undefined) return undefined
  if (materials.booleans.deep_review_transfer !== true) return undefined
  const title = input.title ?? materials.text.title_zh ?? materials.text.title
  // 影响市场：判读字段目前是多值列表；退回单值 `market` 的那一份也照用（有就带，不编）。
  const marketTargets = materials.lists.market ?? (materials.text.market === undefined ? undefined : [materials.text.market])
  return buildNewsDeepReviewPackage({
    runId: input.runId,
    itemId: input.itemId,
    title: title ?? '',
    createdAt: input.createdAt,
    // 事实：判读侧写的「这条新闻是什么」优先（读者语言、已按这次判读校对），
    // 评分侧摘的句子只在判读没写时兜底——两者都是素材字段，不再解析原文。
    facts: materials.text.interpretation_fact ?? materials.text.fact_text,
    tags: {
      eventKind: materials.text.event_kind,
      impactTargets: marketTargets,
      entities: materials.lists.entity
    },
    ...(marketTargets === undefined ? {} : { marketImpacts: marketTargets }),
    ...(materials.text.audience === undefined
      ? {}
      : {
          audience: {
            who: materials.text.audience,
            ...(materials.text.economic_impact === undefined ? {} : { valueLine: materials.text.economic_impact })
          }
        }),
    ...(input.sourceUrl === undefined ? {} : { sourceUrl: input.sourceUrl }),
    ...(input.snapshot === undefined ? {} : { snapshot: input.snapshot }),
    ...(materials.text.deep_review_reason === undefined ? {} : { reason: materials.text.deep_review_reason })
  })
}

/**
 * 转出（去重与上限全在 store 里，这里不再算一遍）。
 * 返回 `undefined` 表示「这一次不该转」（没素材 / 判否 / 缺件）；store 抛错由调用方那层接住。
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
