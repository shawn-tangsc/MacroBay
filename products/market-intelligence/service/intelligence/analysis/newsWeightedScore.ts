import { synthesizeMagnitudeOf, type NewsMagnitude } from '../news-sentiment/newsSentimentMagnitude'
import { parseImpactGradeAnswer } from '../news-sentiment/newsSentimentImpactGradeQuestion'

/**
 * 申猴第一问：权重评分（2026-12-16）。
 *
 * 量级不再由本地判定模型打，改由申猴在第一问按同一份清单判 S1–S5；代码只负责
 * 拼题面、解析回答、按 `newsSentimentMagnitude` 的唯一算法加总。
 */
export function newsWeightedScoreQuestion(input: Readonly<{
  title: string
  publishedAt?: string
  triggerFactValue?: string
  articleText?: string
  factSummary?: Readonly<{ facts: string; quotes: readonly string[] }>
}>): string {
  return [
    '先给这条新闻做权重评分。按上面的 7 行格式回答，不要写别的。',
    `标题：${input.title}`,
    ...(input.publishedAt === undefined ? [] : [`发布时间（UTC）：${input.publishedAt}`]),
    ...(input.triggerFactValue === undefined ? [] : [`已知新闻摘要：${input.triggerFactValue}`]),
    ...(input.articleText === undefined || input.articleText.trim().length === 0
      ? []
      : [`新闻正文：\n${input.articleText.slice(0, 4000)}`]),
    ...(input.factSummary === undefined ? [] : [
      `已知事实：${input.factSummary.facts}`,
      ...(input.factSummary.quotes.length === 0 ? [] : [`原文引句：${input.factSummary.quotes.join(' / ')}`])
    ]),
    '材料不够时，先调用 get_news_material 读取这条新闻的素材，再按要求的 7 行格式回答。'
  ].join('\n')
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
