import { synthesizeMagnitudeOf, type NewsMagnitude } from '../news-sentiment/newsSentimentMagnitude'
import { parseImpactGradeAnswer } from '../news-sentiment/newsSentimentImpactGradeQuestion'
import type { NewsSentimentEventKind } from '../schema/newsSentiment'

/**
 * 申猴第一问：权重评分（2026-12-16）。
 *
 * 量级不再由本地判定模型打，改由申猴在第一问按同一份清单判 S1–S5；代码只负责
 * 拼题面、解析回答、按 `newsSentimentMagnitude` 的唯一算法加总。
 */
export function newsWeightedScoreQuestion(input: Readonly<{
  title: string
  /** 条目 id：第一问必须带上，模型靠它调 `get_news_material` 取素材（2026-12-19 真库两条空标题）。 */
  itemId?: string
  publishedAt?: string
  triggerFactValue?: string
  articleText?: string
  factSummary?: Readonly<{ facts: string; quotes: readonly string[] }>
}>): string {
  return [
    '先给这条新闻做权重评分并归一个事件类。按上面的 8 行格式回答，不要写别的。',
    `标题：${input.title}`,
    ...(input.itemId === undefined || input.itemId.trim() === '' ? [] : [`条目 id（itemId）：${input.itemId.trim()}`]),
    ...(input.publishedAt === undefined ? [] : [`发布时间（UTC）：${input.publishedAt}`]),
    ...(input.triggerFactValue === undefined ? [] : [`已知新闻摘要：${input.triggerFactValue}`]),
    ...(input.articleText === undefined || input.articleText.trim().length === 0
      ? []
      : [`新闻正文：\n${input.articleText.slice(0, 4000)}`]),
    ...(input.factSummary === undefined ? [] : [
      `已知事实：${input.factSummary.facts}`,
      ...(input.factSummary.quotes.length === 0 ? [] : [`原文引句：${input.factSummary.quotes.join(' / ')}`])
    ]),
    '材料不够时，先调用 get_news_material 读取这条新闻的素材，再按要求的 8 行格式回答。'
  ].join('\n')
}

export const WEIGHTED_SCORE_ITEMS = Object.freeze(['s1', 's2', 's3', 's4', 's5'] as const)
export type WeightedScoreItem = (typeof WEIGHTED_SCORE_ITEMS)[number]

/**
 * 第一问回答里缺了哪几项（S1–S5 中没解析出 0–3 整数的那些）。
 *
 * 解析仍严格（缺项＝那一项不存在，不拿 0 顶）；这里只回答「缺哪几项」，给同一问的补答用。
 */
export function missingWeightedScoreItems(answer: string): readonly WeightedScoreItem[] {
  const parsed = parseImpactGradeAnswer(answer)
  return WEIGHTED_SCORE_ITEMS.filter(item => parsed[item] === undefined)
}

/**
 * 第一问顺手答的 13 类事件类（2026-12-24 写回，S4）：只解 `eventKind=` 那一行。
 *
 * **不是评分的必答项**：缺这一行或值不在闭集里，只是这次没有类（不猜、不拿 `other` 顶、
 * 不判整条评分失败）；下游按「没有 event_kind 就不进候选」处理。这样一条分类没答出来
 * 不会把已经答完的 S1–S5 与后面的判读一起拖死。
 */
export function eventKindOfWeightedScoreAnswer(answer: string): Readonly<{
  eventKind?: NewsSentimentEventKind
  reason?: string
}> {
  const parsed = parseImpactGradeAnswer(answer)
  if (parsed.eventKind === undefined) return {}
  return {
    eventKind: parsed.eventKind,
    ...(parsed.eventKindReason === undefined ? {} : { reason: parsed.eventKindReason })
  }
}

/**
 * 第一问的**同一问再问一次**：只发问题本身 + 指出缺哪几项、按题面补成 0–3 的整数。
 * 最多问一次；仍缺就落 `score-missing:<缺项>`，不把缺失默认成 0。
 */
export function weightedScoreRetryQuestion(baseQuestion: string, missing: readonly WeightedScoreItem[]): string {
  const names = missing.map(item => item.toUpperCase()).join('、')
  return [
    baseQuestion,
    `上一次回答缺少 ${names}。请按题面把这几项补成 0–3 的整数（原文没有对应事实就按题面给 0；真的读不到新闻内容才留空并写明读不到），其余项照上一次的回答。`
  ].join('\n\n')
}

/** 申猴第一问的回答 → 量级（清单五项 + 代码算出的 score/magnitude）。 */
export function magnitudeOfWeightedScoreAnswer(answer: string): NewsMagnitude | undefined {
  const parsed = parseImpactGradeAnswer(answer)
  const synthesized = synthesizeMagnitudeOf(parsed)
  const reasons = parsed.evidences ?? {}
  const grade: NewsMagnitude = {
    ...(parsed.s1 === undefined ? {} : { s1: parsed.s1 }),
    ...(parsed.s2 === undefined ? {} : { s2: parsed.s2 }),
    ...(parsed.s3 === undefined ? {} : { s3: parsed.s3 }),
    ...(parsed.s4 === undefined ? {} : { s4: parsed.s4 }),
    ...(parsed.s5 === undefined ? {} : { s5: parsed.s5 }),
    ...(synthesized === undefined ? {} : synthesized),
    ...(reasons.s1 === undefined ? {} : { s1Reason: reasons.s1 }),
    ...(reasons.s2 === undefined ? {} : { s2Reason: reasons.s2 }),
    ...(reasons.s3 === undefined ? {} : { s3Reason: reasons.s3 }),
    ...(reasons.s4 === undefined ? {} : { s4Reason: reasons.s4 }),
    ...(reasons.s5 === undefined ? {} : { s5Reason: reasons.s5 }),
    ...(parsed.systemic === undefined ? {} : { systemic: parsed.systemic }),
    ...(parsed.sensitivity === undefined ? {} : { sensitivity: parsed.sensitivity })
  }
  return Object.keys(grade).length === 0 ? undefined : grade
}
